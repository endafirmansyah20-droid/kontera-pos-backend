const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const BuktiTransfer = require('../models/BuktiTransfer');
const PembayaranLangganan = require('../models/PembayaranLangganan');
const kabariAkun = require('./kabariAkun');

// Bukti transfer memuat data rekening orang, jadi disimpan di luar folder uploads yang terbuka
// untuk umum. Hanya bisa dilihat superadmin lewat alamat yang butuh login.
const FOLDER = process.env.BUKTI_DIR || path.join(os.homedir(), 'bukti-transfer');
const HARI = 86400000;

// Jenis foto dilihat dari isinya, bukan dari nama atau keterangan pengirimnya.
function jenisFoto(b) {
  if (!Buffer.isBuffer(b) || b.length < 100) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
async function simpanFoto(isi, jenis) {
  await fs.promises.mkdir(FOLDER, { recursive: true, mode: 0o700 });
  const nama = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${jenis}`;
  await fs.promises.writeFile(path.join(FOLDER, nama), isi, { mode: 0o600 });
  return nama;
}
const lokasiFoto = (nama) => path.join(FOLDER, path.basename(nama));
const hapusFoto = (nama) => fs.promises.unlink(lokasiFoto(nama)).catch(() => {});

// Yang perlu dilihat owner di halaman bayar: bukti yang sedang dicek, atau penolakan terakhir
// selama seminggu kalau sesudahnya belum ada pembayaran lain.
async function untukOwner(owner) {
  const b = await BuktiTransfer.findOne({ owner }).sort({ createdAt: -1 }).select('status bank pengirim bulan jumlah alasan diputusPada createdAt').lean();
  if (!b || b.status === 'diterima') return null;
  if (b.status === 'ditolak' && (Date.now() - b.diputusPada > 7 * HARI
    || await PembayaranLangganan.exists({ owner, createdAt: { $gt: b.diputusPada } }))) return null;
  return b;
}

const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;
const tanggal = (d) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
const kalimat = (b) => (b.status === 'diterima'
  ? { judul: 'Pembayaran diterima', isi: `Transfer ${rupiah(b.jumlah)} sudah kami terima.${b.berlakuSampai ? ` Langganan aktif sampai ${tanggal(b.berlakuSampai)}.` : ''}` }
  : { judul: 'Bukti transfer ditolak', isi: `${b.alasan}. Buka menu Cabang, lalu Bayar, untuk mengirim bukti lagi.` });

const kabariHasil = (b) => { const k = kalimat(b); return kabariAkun([b.owner], k.judul, k.isi, 'langganan'); };

// Isi lonceng Owner.
async function untukLonceng(owner, kini = new Date()) {
  const daftar = await BuktiTransfer.find({ owner, status: { $ne: 'menunggu' }, diputusPada: { $gte: new Date(kini - 7 * HARI) } }).sort({ diputusPada: -1 }).limit(5).lean();
  return daftar.map(b => {
    const k = kalimat(b);
    return { id: `transfer-langganan-${b._id}`, type: 'subscription', severity: b.status === 'ditolak' ? 'danger' : 'info', title: k.judul, message: k.isi, meta: {}, createdAt: b.diputusPada };
  });
}

module.exports = { FOLDER, jenisFoto, simpanFoto, lokasiFoto, hapusFoto, untukOwner, untukLonceng, kabariHasil };
