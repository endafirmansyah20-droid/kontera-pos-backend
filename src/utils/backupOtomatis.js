const fs   = require('fs');
const os   = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { Writable } = require('stream');
const { pipeline } = require('stream/promises');
const mongoose = require('mongoose');
const { tanggalWIB } = require('./modalHarian');

// Backup seluruh database tiap malam memakai mongodump (proses terpisah, jadi aplikasi tidak terbebani).
// Hanya berjalan kalau FOLDER sudah dibuat, supaya backend lokal tidak ikut menyalin data asli.
// Catatan hasil disimpan sebagai berkas, bukan di database: saat database bermasalah pun tetap terbaca.
const FOLDER  = process.env.BACKUP_DIR || path.join(os.homedir(), 'cadangan-db', 'harian');
const CATATAN = path.join(FOLDER, 'catatan.json');
const PROGRAM = process.env.MONGODUMP || 'mongodump';

const MULAI_MENIT   = 30;               // 00.30 WIB, setelah Modal Harian tercatat
const SIMPAN        = 7;
const JEDA_ULANG    = [10, 30, 60];     // menit; setelah itu tiap 3 jam sampai berhasil
const JEDA_LAMA     = 180;
const KABARI_SETELAH = JEDA_ULANG.length + 1; // percobaan gagal sebelum superadmin dikabari
const BATAS_WAKTU_MS = 20 * 60 * 1000;
const SISA_DISK_MIN  = 1024 ** 3;

const POLA_FILE = /^kontera-(\d{4}-\d{2}-\d{2})\.archive\.gz$/;
const namaFile  = (tanggal) => `kontera-${tanggal}.archive.gz`;
const aktif     = () => fs.existsSync(FOLDER);

class GagalBackup extends Error {} // pesannya aman ditampilkan ke superadmin

function bacaCatatan() {
  try {
    const c = JSON.parse(fs.readFileSync(CATATAN, 'utf8'));
    return { hari: c.hari || {}, unduhTerakhir: c.unduhTerakhir || null };
  } catch { return { hari: {}, unduhTerakhir: null }; }
}
function tulisCatatan(c) {
  fs.writeFileSync(`${CATATAN}.baru`, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.renameSync(`${CATATAN}.baru`, CATATAN);
}

function jalankanDump(tujuan) {
  // Alamat database berisi password: lewat berkas sementara, bukan argumen yang terlihat di daftar proses.
  const konf = path.join(FOLDER, `.konf-${process.pid}`);
  fs.writeFileSync(konf, `uri: ${JSON.stringify(process.env.MONGODB_URI)}\n`, { mode: 0o600 });
  return new Promise((resolve, reject) => {
    const anak = spawn(PROGRAM, [`--config=${konf}`, '--gzip', `--archive=${tujuan}`], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let log = '', habisWaktu = false;
    const batas = setTimeout(() => { habisWaktu = true; anak.kill('SIGKILL'); }, BATAS_WAKTU_MS);
    if (anak.pid) { try { os.setPriority(anak.pid, 10); } catch { /* prioritas rendah tidak wajib */ } }
    anak.stderr.on('data', d => { log += d; });
    anak.on('error', e => { clearTimeout(batas); reject(new GagalBackup(e.code === 'ENOENT' ? 'Program mongodump tidak ada di server' : 'Program backup tidak bisa dijalankan')); });
    anak.on('close', kode => {
      clearTimeout(batas);
      if (kode === 0) return resolve(log);
      console.error('[backup] mongodump:', log.replace(/mongodb(\+srv)?:\/\/\S+/g, '(alamat database)').split('\n').slice(-6).join(' | '));
      reject(new GagalBackup(habisWaktu ? 'Backup terlalu lama lalu dihentikan' : 'Server tidak bisa membaca seluruh database'));
    });
  }).finally(() => fs.rmSync(konf, { force: true }));
}

async function periksaFile(lokasi) {
  try { await pipeline(fs.createReadStream(lokasi), zlib.createGunzip(), new Writable({ write(_c, _e, selesai) { selesai(); } })); }
  catch { throw new GagalBackup('File backup rusak saat diperiksa'); }
}

async function buatBackup(tanggal) {
  const disk = await fs.promises.statfs?.(FOLDER); // belum ada di Node 18 versi awal
  if (disk && disk.bavail * disk.bsize < SISA_DISK_MIN) throw new GagalBackup('Ruang server hampir penuh');

  const db = mongoose.connection.db;
  const semua = (await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray())
    .map(c => c.name).filter(n => !n.startsWith('system.'));
  const sementara = path.join(FOLDER, `${namaFile(tanggal)}.proses`);
  try {
    const log = await jalankanDump(sementara);
    const jumlah = {};
    for (const [, nama, n] of log.matchAll(/done dumping `?[^.\s`]+\.([^\s`]+)`? \((\d+) documents?\)/g)) jumlah[nama] = Number(n);
    const kurang = semua.filter(n => !(n in jumlah));
    if (kurang.length) {
      console.error('[backup] tidak ikut:', kurang.join(', '));
      throw new GagalBackup(`Backup tidak lengkap, ${kurang.length} kelompok data tidak ikut`);
    }
    await periksaFile(sementara);
    fs.chmodSync(sementara, 0o600);
    fs.renameSync(sementara, path.join(FOLDER, namaFile(tanggal)));
    return {
      ukuran: fs.statSync(path.join(FOLDER, namaFile(tanggal))).size,
      kelompok: semua.length, transaksi: jumlah.transactions || 0, toko: jumlah.cabangs || 0,
    };
  } finally { fs.rmSync(sementara, { force: true }); }
}

const daftarFile = () => fs.readdirSync(FOLDER).filter(f => POLA_FILE.test(f)).sort().reverse();

// Dipanggil hanya setelah ada backup baru yang sudah diperiksa.
function rapikan(catatan) {
  daftarFile().slice(SIMPAN).forEach(f => fs.rmSync(path.join(FOLDER, f), { force: true }));
  const ada = new Set(daftarFile().map(f => f.match(POLA_FILE)[1]));
  const terbaru = new Set(Object.keys(catatan.hari).sort().reverse().slice(0, SIMPAN));
  for (const t of Object.keys(catatan.hari)) if (!ada.has(t) && !terbaru.has(t)) delete catatan.hari[t];
}

async function kabariSuperadmin(pesan) {
  try {
    const kirim = require('./kirimNotif').ambilPengirim();
    if (!kirim) return;
    const User = require('../models/User');
    const PerangkatNotif = require('../models/PerangkatNotif');
    const akun = await User.find({ role: 'superadmin', isActive: true }).distinct('_id');
    const hp = await PerangkatNotif.find({ user: { $in: akun } }).select('token').lean();
    await Promise.all(hp.map(p => kirim(p.token, { judul: 'Backup database gagal', isi: pesan, data: { jenis: 'backup_gagal' }, kanal: 'pengumuman' })));
  } catch (err) { console.error('[backup] kabar ke superadmin gagal:', err.message); }
}

let sedangJalan = false;
async function jalankanBackup() {
  if (sedangJalan) return null;
  sedangJalan = true;
  const tanggal = tanggalWIB();
  try {
    const percobaan = (bacaCatatan().hari[tanggal]?.percobaan || 0) + 1;
    let hasil;
    try { hasil = { status: 'berhasil', ...(await buatBackup(tanggal)) }; }
    catch (err) {
      if (!(err instanceof GagalBackup)) console.error('[backup] gagal:', err.message);
      hasil = { status: 'gagal', pesan: err instanceof GagalBackup ? err.message : 'Terjadi gangguan di server saat membuat backup' };
    }
    // Dibaca ulang: superadmin bisa mengunduh selagi backup berjalan.
    const catatan = bacaCatatan();
    catatan.hari[tanggal] = { ...hasil, percobaan, pada: new Date().toISOString() };
    if (hasil.status === 'berhasil') rapikan(catatan);
    tulisCatatan(catatan);
    console.log(`[backup] ${tanggal} percobaan ${percobaan}: ${hasil.status}${hasil.pesan ? `, ${hasil.pesan}` : `, ${(hasil.ukuran / 1048576).toFixed(1)} MB`}`);
    if (hasil.status === 'gagal' && percobaan === KABARI_SETELAH) await kabariSuperadmin(`${hasil.pesan}. Sudah dicoba ${percobaan} kali. Buka menu Database untuk melihatnya.`);
    return catatan.hari[tanggal];
  } finally { sedangJalan = false; }
}

// Kapan percobaan berikutnya untuk hari ini; null = tidak ada (sudah berhasil).
function cobaLagiPada(h) {
  if (!h || h.status !== 'gagal') return null;
  return new Date(new Date(h.pada).getTime() + (JEDA_ULANG[h.percobaan - 1] || JEDA_LAMA) * 60000);
}

function waktunyaBackup(sekarang = new Date()) {
  const wib = new Date(sekarang.getTime() + 7 * 3600000);
  if (wib.getUTCHours() * 60 + wib.getUTCMinutes() < MULAI_MENIT) return false;
  const h = bacaCatatan().hari[tanggalWIB(sekarang)];
  return !h || (h.status === 'gagal' && sekarang >= cobaLagiPada(h));
}

function status() {
  if (!aktif()) return { aktif: false };
  const catatan = bacaCatatan();
  const file = new Set(daftarFile());
  const hari = Object.keys(catatan.hari).sort().reverse()
    .map(tanggal => ({ tanggal, ...catatan.hari[tanggal], bisaUnduh: file.has(namaFile(tanggal)) }));
  return {
    aktif: true, sedangJalan, hari,
    unduhTerakhir: catatan.unduhTerakhir,
    cobaLagiPada: hari[0]?.tanggal === tanggalWIB() ? cobaLagiPada(hari[0]) : null,
  };
}

function lokasiFile(tanggal) {
  const lokasi = path.join(FOLDER, namaFile(tanggal));
  return POLA_FILE.test(namaFile(tanggal)) && fs.existsSync(lokasi) ? lokasi : null;
}
function catatUnduhan() {
  const c = bacaCatatan();
  c.unduhTerakhir = new Date().toISOString();
  tulisCatatan(c);
}

function mulaiPenjadwalBackup() {
  if (!aktif()) return console.log(`[backup] tidak aktif: folder ${FOLDER} belum ada`);
  // Sisa proses yang terhenti karena server dimulai ulang.
  fs.readdirSync(FOLDER).filter(f => f.endsWith('.proses') || f.startsWith('.konf-')).forEach(f => fs.rmSync(path.join(FOLDER, f), { force: true }));
  const cek = () => { if (waktunyaBackup()) jalankanBackup().catch(err => console.error('[backup] gagal:', err.message)); };
  setInterval(cek, 5 * 60 * 1000);
  setTimeout(cek, 60 * 1000); // beri server waktu menyala dulu
  console.log('[backup] aktif, tiap malam 00.30 WIB');
}

module.exports = { status, jalankanBackup, waktunyaBackup, lokasiFile, namaFile, catatUnduhan, mulaiPenjadwalBackup };
