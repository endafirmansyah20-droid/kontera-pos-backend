const mongoose   = require('mongoose');
const Absensi    = require('../models/Absensi');
const AturanGaji = require('../models/AturanGaji');
const Cabang     = require('../models/Cabang');
const ClosingKas = require('../models/ClosingKas');
const DataGaji   = require('../models/DataGaji');
const Pengumuman = require('../models/Pengumuman');
const SlipGaji   = require('../models/SlipGaji');
const User       = require('../models/User');
const { Settings } = require('../models/index');
const { kirimKeHP } = require('../utils/pengumuman');
const { hitungSlip, rentangBulan, kodeBuatan, BISA_DIKOREKSI } = require('../utils/gaji');
const { absenPernahMati } = require('../utils/fitur');
const PengaturanFitur = require('../models/PengaturanFitur');

const STAF = ['admin', 'karyawan'];
const MAKS_RP = 1e9;
const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const tolak = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const aman  = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};
const teks = (v, maks) => (typeof v === 'string' ? v.trim().slice(0, maks) : '');
const rupiahSah = (v) => Number.isInteger(v) && v >= 0 && v <= MAKS_RP;
const bulanSah = (b) => typeof b === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(b);
const bulanIni = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 7);
const labelBulan = (b) => `${NAMA_BULAN[Number(b.slice(5)) - 1]} ${b.slice(0, 4)}`;
// Jabatan yang berlaku di suatu bulan: ganti jabatan di tengah bulan baru dihitung bulan berikutnya.
const rolePada = (u, bulan) => (u.riwayatRole || []).find(r => new Date(+r.pada + 7 * 36e5).toISOString().slice(0, 7) >= bulan)?.dari || u.role;
const samarkan = (r) => (r ? (r.length > 4 ? `****${r.slice(-4)}` : r) : '');
const nomorSlip = (s) => (s.urut ? `SG-${s.bulan}-${String(s.urut).padStart(3, '0')}` : '');

// ── Aturan ──────────────────────────────────────────────────────
// Semua karyawan dan admin di cabang owner, untuk dipilih di pendapatan/potongan buatan sendiri.
async function karyawanOwner(ownerId) {
  const cabangs = await Cabang.find({ owner: ownerId }).select('nama').lean();
  const users = await User.find({ cabang: { $in: cabangs.map(c => c._id) }, role: { $in: STAF } }).select('name cabang isActive').sort('name').lean();
  return users.map(u => ({ _id: u._id, name: u.name, aktif: u.isActive !== false, cabangNama: cabangs.find(c => String(c._id) === String(u.cabang)).nama }));
}

const JENIS_BARIS = ['pendapatan', 'potongan'];
const namaBaris = (v) => teks(v, 200).replace(/\s+/g, ' ');

exports.aturan = aman(async (req, res) => {
  const [ada, karyawan] = await Promise.all([AturanGaji.findOne({ owner: req.user._id }).lean(), karyawanOwner(req.user._id)]);
  res.json({ success: true, data: ada || new AturanGaji({ owner: req.user._id }).toObject(), sudahDiatur: !!ada, karyawan });
});

// Mengembalikan { salah } atau { daftar } yang siap disimpan.
async function periksaBuatan(ownerId, masuk) {
  if (!Array.isArray(masuk) || masuk.length > 30) return { salah: 'Pendapatan dan potongan buatan sendiri paling banyak 30' };
  const lama = new Set(((await AturanGaji.findOne({ owner: ownerId }).select('buatan._id').lean())?.buatan || []).map(b => String(b._id)));
  const milik = new Set((await karyawanOwner(ownerId)).map(k => String(k._id)));
  const daftar = [], nama = new Set();
  for (const b of masuk) {
    const n = namaBaris(b?.nama);
    if (!JENIS_BARIS.includes(b?.jenis)) return { salah: 'Jenis pendapatan atau potongan tidak valid' };
    if (!n || n.length > 40) return { salah: `Tulis nama ${b.jenis} buatan sendiri, paling panjang 40 huruf` };
    if (!rupiahSah(b.nilai) || !b.nilai) return { salah: `Isi besar ${n}` };
    const kunci = `${b.jenis}:${n.toLowerCase()}`;
    if (nama.has(kunci)) return { salah: `Ada dua ${b.jenis} bernama ${n}` };
    nama.add(kunci);
    const semua = b.semua !== false;
    const orang = semua ? [] : [...new Set((Array.isArray(b.orang) ? b.orang : []).map(String))].filter(id => milik.has(id));
    if (!semua && !orang.length) return { salah: `Pilih siapa yang mendapat ${n}` };
    const id = String(b._id || '');
    daftar.push({ _id: lama.delete(id) ? id : new mongoose.Types.ObjectId(), jenis: b.jenis, nama: n, nilai: b.nilai, semua, orang });
  }
  return { daftar };
}

exports.simpanAturan = aman(async (req, res) => {
  const b = req.body || {};
  const angka = (v, min, maks) => Number.isInteger(v) && v >= min && v <= maks;
  if (!angka(b.hariKerja, 1, 31)) return tolak(res, 'Hari kerja sebulan harus 1 sampai 31');
  if (!angka(b.liburSebulan, 0, 30)) return tolak(res, 'Jatah libur sebulan harus 0 sampai 30');
  const isi = { hariKerja: b.hariKerja, liburSebulan: b.liburSebulan };
  for (const [k, nama] of [['uangHarian', 'Uang harian'], ['premiHadir', 'Premi hadir'], ['lembur', 'Lembur']]) {
    const nilai = b[k]?.nilai ?? 0;
    if (!rupiahSah(nilai)) return tolak(res, `${nama} tidak valid`);
    if (b[k]?.aktif && !nilai) return tolak(res, `Isi besar ${nama.toLowerCase()} atau matikan aturannya`);
    isi[k] = { aktif: !!b[k]?.aktif, nilai };
  }
  const tingkat = Array.isArray(b.tunjangan?.tingkat) ? b.tunjangan.tingkat : [];
  if (tingkat.length > 20 || !tingkat.every(t => angka(t?.tahun, 1, 50) && rupiahSah(t?.nilai))) return tolak(res, 'Tunjangan masa kerja tidak valid');
  if (new Set(tingkat.map(t => t.tahun)).size !== tingkat.length) return tolak(res, 'Ada tahun masa kerja yang sama');
  if (b.tunjangan?.aktif && !tingkat.length) return tolak(res, 'Isi minimal satu tunjangan masa kerja atau matikan aturannya');
  isi.tunjangan = { aktif: !!b.tunjangan?.aktif, tingkat: tingkat.map(({ tahun, nilai }) => ({ tahun, nilai })).sort((a, c) => a.tahun - c.tahun) };
  isi.minus = { aktif: !!b.minus?.aktif, termasukAdmin: b.minus?.termasukAdmin !== false };
  const jatah = b.cuti?.jatah ?? 0;
  if (!angka(jatah, 0, 365)) return tolak(res, 'Jatah cuti tidak valid');
  isi.cuti = { aktif: !!b.cuti?.aktif, jatah };
  if (b.buatan !== undefined) { // aplikasi lama tidak mengirimnya, jadi yang tersimpan dibiarkan
    const { salah, daftar } = await periksaBuatan(req.user._id, b.buatan);
    if (salah) return tolak(res, salah);
    isi.buatan = daftar;
  }
  const data = await AturanGaji.findOneAndUpdate({ owner: req.user._id }, { $set: isi }, { new: true, upsert: true, setDefaultsOnInsert: true }).lean();
  res.json({ success: true, data });
});

// ── Data karyawan ───────────────────────────────────────────────
// Karyawan harus berada di cabang milik owner ini.
async function karyawanMilik(ownerId, userId) {
  if (!mongoose.isValidObjectId(userId)) return null;
  const user = await User.findOne({ _id: userId, role: { $in: STAF } }).select('name role cabang').lean();
  return user?.cabang && await Cabang.exists({ _id: user.cabang, owner: ownerId }) ? user : null;
}

exports.simpanData = aman(async (req, res) => {
  const user = await karyawanMilik(req.user._id, req.params.userId);
  if (!user) return tolak(res, 'Karyawan tidak ditemukan', 404);
  const { gajiPokok } = req.body;
  if (!rupiahSah(gajiPokok)) return tolak(res, 'Gaji pokok tidak valid');
  const mulaiKerja = teks(req.body.mulaiKerja, 10);
  if (mulaiKerja && (!/^\d{4}-\d{2}-\d{2}$/.test(mulaiKerja) || new Date(`${mulaiKerja}T00:00:00Z`).toJSON()?.slice(0, 10) !== mulaiKerja)) return tolak(res, 'Tanggal mulai kerja tidak valid');
  const isi = { gajiPokok, mulaiKerja, jabatan: teks(req.body.jabatan, 40), bank: teks(req.body.bank, 30), rekening: teks(req.body.rekening, 30) };
  await DataGaji.updateOne({ user: user._id }, { $set: isi }, { upsert: true });
  res.json({ success: true });
});

// ── Menyusun slip ───────────────────────────────────────────────
async function susun(owner, bulan, cabangId) {
  const { mulai, akhir } = rentangBulan(bulan);
  const selesai = bulan < bulanIni();
  const [aturanAda, cabangs] = await Promise.all([
    AturanGaji.findOne({ owner: owner._id }).lean(),
    Cabang.find({ owner: owner._id, ...(cabangId && { _id: cabangId }) }).select('nama alamat telepon').lean(),
  ]);
  const aturan = aturanAda || new AturanGaji({ owner: owner._id }).toObject();
  const idCabang = cabangs.map(c => c._id);
  const semua = await User.find({ cabang: { $in: idCabang }, role: { $in: STAF }, createdAt: { $lt: akhir } }).select('name role cabang isActive riwayatRole').sort('name').lean();
  const idUser = semua.map(u => u._id);
  const { mulai: awalTahun } = rentangBulan(`${bulan.slice(0, 4)}-01`);

  const [data, absen, closing, slips, setelan, saklar] = await Promise.all([
    DataGaji.find({ user: { $in: idUser } }).lean(),
    Absensi.find({ user: { $in: idUser }, tanggal: { $gte: awalTahun, $lt: akhir } }).select('user tanggal status approvalStatus checkIn.waktu lembur').lean(),
    ClosingKas.find({ cabang: { $in: idCabang }, createdAt: { $gte: mulai, $lt: akhir }, cashMinus: { $gt: 0 } }).select('cabang type cashMinus cashPlus cashPlusUsed').lean(),
    SlipGaji.find({ owner: owner._id, bulan, user: { $in: idUser } }).lean(),
    Settings.find({ cabang: { $in: idCabang } }).select('cabang storeName storeAddress storePhone').lean(),
    PengaturanFitur.findOne({ owner: owner._id }).select('riwayatAbsen').lean(),
  ]);

  const rekap = new Map(semua.map(u => [String(u._id), { hadir: 0, izin: 0, sakit: 0, cuti: 0, menitLembur: 0, cutiSebelumnya: 0, menunggu: 0 }]));
  for (const a of absen) {
    const r = rekap.get(String(a.user));
    const sah = a.status === 'hadir' || a.approvalStatus === 'disetujui';
    if (a.tanggal < mulai) { if (a.status === 'cuti' && sah) r.cutiSebelumnya += 1; continue; }
    if (sah) r[a.status] += 1;
    else if (a.approvalStatus === 'pending') r.menunggu += 1;
    for (const l of a.lembur || []) {
      if (l.approvalStatus === 'disetujui') r.menitLembur += l.durasiMenit || 0;
      else if (l.approvalStatus === 'pending') r.menunggu += 1;
    }
  }

  // Sama dengan pool Cash Minus di menu Closing: di closing produk, stok lebih dan
  // Cash Plus yang dipakai mengurangi minusnya.
  const minusCabang = {};
  for (const c of closing) {
    const n = c.type === 'produk' ? Math.max(0, c.cashMinus - (c.cashPlus || 0) - (c.cashPlusUsed || 0)) : c.cashMinus;
    minusCabang[c.cabang] = (minusCabang[c.cabang] || 0) + n;
  }

  // Yang sudah nonaktif tetap mendapat slip untuk bulan terakhir ia bekerja.
  const slipUser = new Map(slips.map(s => [String(s.user), s]));
  const tampil = semua.filter(u => u.isActive || rekap.get(String(u._id)).hadir > 0 || slipUser.has(String(u._id)));
  const dataUser = new Map(data.map(d => [String(d.user), d]));
  const sudahMulai = (u) => !((dataUser.get(String(u._id))?.mulaiKerja || '').slice(0, 7) > bulan);
  const ikutMinus = (u) => (rolePada(u, bulan) === 'karyawan' || aturan.minus.termasukAdmin) && sudahMulai(u);
  const orang = {};
  tampil.filter(ikutMinus).forEach(u => { orang[u.cabang] = (orang[u.cabang] || 0) + 1; });

  const daftar = tampil.map(u => {
    const id = String(u._id);
    const d = { gajiPokok: 0, jabatan: '', bank: '', rekening: '', mulaiKerja: '', ...dataUser.get(id) };
    const slip = slipUser.get(id);
    const cabang = cabangs.find(c => String(c._id) === String(u.cabang));
    const r = rekap.get(id);
    // Kop memakai nama toko dari Pengaturan; kalau belum pernah diisi, nama cabang.
    const toko = setelan.find(s => String(s.cabang) === String(u.cabang)) || {};
    const namaToko = toko.storeName && toko.storeName !== Settings.schema.path('storeName').defaultValue ? toko.storeName : cabang.nama;
    const jabatan = d.jabatan || (rolePada(u, bulan) === 'admin' ? 'Admin' : 'Karyawan');
    const terkirim = slip?.status === 'terkirim';
    const tanpaAbsen = absenPernahMati(saklar?.riwayatAbsen, u.cabang, mulai, akhir);
    const isi = terkirim ? slip.isi : {
      bulan, periode: labelBulan(bulan), nama: u.name, jabatan, mulaiKerja: d.mulaiKerja,
      rekening: d.rekening ? `${d.bank ? `${d.bank} ` : ''}${samarkan(d.rekening)}` : '',
      toko: namaToko, cabang: namaToko === cabang.nama ? '' : cabang.nama,
      alamat: toko.storeAddress || cabang.alamat || '', telepon: toko.storePhone || cabang.telepon || '', penyetuju: owner.name,
      ...hitungSlip({ aturan, data: d, rekap: r, bulan, selesai, tanpaAbsen, koreksi: slip?.koreksi || {},
        buatan: (aturan.buatan || []).filter(b => b.semua || b.orang.some(o => String(o) === id)),
        minus: { total: minusCabang[u.cabang] || 0, orang: orang[u.cabang] || 0, ikut: ikutMinus(u) } }),
    };
    return {
      user: u._id, nama: u.name, role: u.role, aktif: u.isActive !== false, cabang: u.cabang, cabangNama: cabang.nama,
      data: { gajiPokok: d.gajiPokok, jabatan: d.jabatan, bank: d.bank, rekening: d.rekening, mulaiKerja: d.mulaiKerja },
      status: terkirim ? 'terkirim' : 'draf', nomor: slip ? nomorSlip(slip) : '', dikirimPada: terkirim ? slip.dikirimPada : null,
      koreksi: slip?.koreksi || {}, riwayat: slip?.riwayat || [], menunggu: tanpaAbsen ? 0 : r.menunggu, tanpaAbsen, belumLengkap: !d.gajiPokok, isi,
    };
  });
  return { daftar, selesai, sudahDiatur: !!aturanAda };
}

exports.daftar = aman(async (req, res) => {
  const bulan = req.query.bulan || bulanIni();
  if (!bulanSah(bulan) || bulan > bulanIni()) return tolak(res, 'Bulan tidak valid');
  const { cabang } = req.query;
  if (cabang && !(mongoose.isValidObjectId(cabang) && await Cabang.exists({ _id: cabang, owner: req.user._id }))) return tolak(res, 'Cabang bukan milik Anda', 403);
  res.json({ success: true, bulan, periode: labelBulan(bulan), ...await susun(req.user, bulan, cabang) });
});

// ── Koreksi satu slip ───────────────────────────────────────────
exports.koreksi = aman(async (req, res) => {
  const { bulan } = req.body;
  if (!bulanSah(bulan) || bulan > bulanIni()) return tolak(res, 'Bulan tidak valid');
  const user = await karyawanMilik(req.user._id, req.params.userId);
  if (!user) return tolak(res, 'Karyawan tidak ditemukan', 404);

  const masuk = req.body.koreksi || {};
  const bersih = {};
  const buatan = (await AturanGaji.findOne({ owner: req.user._id }).select('buatan').lean())?.buatan || [];
  const bisa = [...BISA_DIKOREKSI, ...buatan.map(kodeBuatan)];
  for (const k of bisa) {
    if (masuk[k] == null) continue; // kosong = kembali ke hitungan otomatis
    if (!rupiahSah(masuk[k])) return tolak(res, 'Ada angka yang tidak valid');
    bersih[k] = masuk[k];
  }
  for (const k of ['bonus', 'potonganLain']) {
    if (!rupiahSah(masuk[k] ?? 0)) return tolak(res, 'Ada angka yang tidak valid');
    if (masuk[k]) { bersih[k] = masuk[k]; bersih[`${k}Ket`] = teks(masuk[`${k}Ket`], 80); }
  }
  for (const [k, maks] of [['hariTidakMasuk', 31], ['menitLembur', 31 * 24 * 60]]) {
    const v = masuk[k] ?? 0;
    if (!Number.isInteger(v) || v < 0 || v > maks) return tolak(res, 'Hari tidak masuk atau lembur tidak valid');
    if (v) bersih[k] = v;
  }
  if (masuk.tambahan !== undefined) {
    if (!Array.isArray(masuk.tambahan) || masuk.tambahan.length > 20) return tolak(res, 'Tambahan khusus bulan ini paling banyak 20');
    const tambahan = masuk.tambahan.map(t => ({ jenis: t?.jenis, nama: namaBaris(t?.nama), nilai: t?.nilai }));
    for (const t of tambahan) {
      if (!JENIS_BARIS.includes(t.jenis)) return tolak(res, 'Jenis pendapatan atau potongan tidak valid');
      if (!t.nama || t.nama.length > 40) return tolak(res, `Tulis keterangan ${t.jenis} tambahan, paling panjang 40 huruf`);
      if (!rupiahSah(t.nilai) || !t.nilai) return tolak(res, `Isi besar ${t.nama}`);
    }
    if (tambahan.length) bersih.tambahan = tambahan;
  }
  if (bersih.potonganLain && !bersih.potonganLainKet) return tolak(res, 'Tulis keterangan potongan lain, misalnya kasbon');

  const lama = await SlipGaji.findOne({ user: user._id, bulan }).lean();
  if (lama?.status === 'terkirim') return tolak(res, 'Slip sudah dikirim. Buka lagi dulu untuk mengubahnya.', 409);
  const tulis = (v) => (v == null ? 'otomatis' : v);
  const berubah = [...bisa, 'bonus', 'potonganLain', 'hariTidakMasuk', 'menitLembur'].filter(k => (lama?.koreksi?.[k] ?? null) !== (bersih[k] ?? null));
  const sebut = (t = []) => t.map(x => `${x.jenis} ${x.nama} ${x.nilai}`).join(' + ') || 'kosong';
  const [tLama, tBaru] = [sebut(lama?.koreksi?.tambahan), sebut(bersih.tambahan)];
  const namaKode = new Map(buatan.map(x => [kodeBuatan(x), x.nama]));
  const rincian = [...berubah.map(k => `${namaKode.get(k) || k}: ${tulis(lama?.koreksi?.[k])} -> ${tulis(bersih[k])}`), ...(tLama !== tBaru ? [`tambahan: ${tLama} -> ${tBaru}`] : [])].join(', ');
  // status ikut di saringan: slip yang baru saja dikirim dari perangkat lain tidak tertimpa (index unik menolak)
  try {
    await SlipGaji.updateOne({ user: user._id, bulan, status: 'draf' }, {
      $set: { koreksi: bersih, owner: req.user._id, cabang: user.cabang },
      ...(rincian && { $push: { riwayat: { aksi: 'koreksi', rincian, pada: new Date() } } }),
    }, { upsert: true });
  } catch (err) {
    if (err.code === 11000) return tolak(res, 'Slip sudah dikirim. Muat ulang halaman ini.', 409);
    throw err;
  }
  res.json({ success: true });
});

// ── Kunci dan kirim ─────────────────────────────────────────────
// body: { bulan, slips: [{ user, bersih }] }. `bersih` = angka yang dilihat Owner di layar.
exports.kirim = aman(async (req, res) => {
  const { bulan, slips } = req.body;
  if (!bulanSah(bulan)) return tolak(res, 'Bulan tidak valid');
  if (bulan >= bulanIni()) return tolak(res, 'Bulan ini belum selesai. Slip bisa dikirim mulai tanggal 1 bulan depan.');
  if (!Array.isArray(slips) || !slips.length || slips.length > 500) return tolak(res, 'Pilih slip yang akan dikirim');
  const { daftar, sudahDiatur } = await susun(req.user, bulan);
  if (!sudahDiatur) return tolak(res, 'Isi Aturan Gaji dulu');

  const pilih = [];
  for (const s of new Map(slips.map(x => [String(x?.user), x])).values()) {
    const d = daftar.find(x => String(x.user) === String(s?.user));
    if (!d) return tolak(res, 'Karyawan tidak ditemukan', 404);
    if (d.status === 'terkirim') return tolak(res, `Slip ${d.nama} sudah dikirim. Muat ulang halaman ini.`, 409);
    if (d.belumLengkap) return tolak(res, `Gaji pokok ${d.nama} belum diisi`);
    if (d.isi.bersih < 0) return tolak(res, `Gaji ${d.nama} minus. Periksa potongannya dulu.`);
    if (d.isi.bersih !== s.bersih) return tolak(res, `Angka gaji ${d.nama} berubah sejak Anda membukanya. Periksa lagi sebelum mengirim.`, 409);
    pilih.push(d);
  }

  const terkirim = [];
  let urut = (await SlipGaji.findOne({ owner: req.user._id, bulan, urut: { $type: 'number' } }).sort('-urut').select('urut').lean())?.urut || 0;
  const pada = new Date();
  try {
    for (const d of pilih) {
      const punya = !!d.nomor; // slip yang dibuka lagi memakai nomor lamanya
      if (!punya) urut += 1;
      await SlipGaji.updateOne({ user: d.user, bulan, status: 'draf' }, {
        $set: { status: 'terkirim', isi: d.isi, dikirimPada: pada, owner: req.user._id, cabang: d.cabang, ...(!punya && { urut }) },
        $push: { riwayat: { aksi: 'kirim', rincian: `diterima ${d.isi.bersih}`, pada } },
      }, { upsert: true });
      terkirim.push(d.user);
    }
  } catch (err) {
    if (err.code !== 11000) throw err;
  }
  if (terkirim.length < pilih.length) {
    if (terkirim.length) await kabari(req.user, bulan, terkirim);
    return tolak(res, `${terkirim.length} dari ${pilih.length} slip terkirim. Muat ulang lalu kirim sisanya.`, 409);
  }
  await kabari(req.user, bulan, terkirim);
  res.json({ success: true, data: { terkirim: terkirim.length } });
});

// Lonceng + notifikasi HP, hanya ke karyawan yang slipnya dikirim. Tanpa menyebut angka
// karena notifikasi bisa terbaca orang lain di layar HP.
async function kabari(owner, bulan, users) {
  try {
    const p = await Pengumuman.create({
      dari: 'owner', pengirim: owner._id, semuaCabang: false, khusus: users,
      judul: `Slip gaji ${labelBulan(bulan)}`, isi: 'Slip gaji Anda sudah bisa dilihat di menu Absensi, tab Slip Gaji.',
    });
    kirimKeHP(p).catch(err => console.error('[gaji] gagal kirim ke HP:', err.message));
  } catch (err) { console.error('[gaji] gagal membuat pemberitahuan:', err.message); }
}

// Slip salah kirim: karyawan tidak melihatnya lagi sampai dikirim ulang.
exports.buka = aman(async (req, res) => {
  const { bulan } = req.body;
  if (!bulanSah(bulan) || !mongoose.isValidObjectId(req.params.userId)) return tolak(res, 'Slip tidak ditemukan', 404);
  const r = await SlipGaji.updateOne({ owner: req.user._id, user: req.params.userId, bulan, status: 'terkirim' }, {
    $set: { status: 'draf', isi: null }, $push: { riwayat: { aksi: 'buka', rincian: 'dibuka lagi', pada: new Date() } },
  });
  if (!r.matchedCount) return tolak(res, 'Slip tidak ditemukan', 404);
  res.json({ success: true });
});

// ── Karyawan: slip miliknya yang sudah dikirim ──────────────────
exports.slipSaya = aman(async (req, res) => {
  const slips = await SlipGaji.find({ user: req.user._id, status: 'terkirim' }).sort('-bulan').limit(36).lean();
  const polos = (b) => ({ kode: b.kode, nama: b.nama, ket: b.ket, nilai: b.nilai });
  res.json({ success: true, data: slips.map(s => ({
    _id: s._id, nomor: nomorSlip(s), dikirimPada: s.dikirimPada,
    isi: { ...s.isi, pendapatan: s.isi.pendapatan.map(polos), potongan: s.isi.potongan.map(polos) },
  })) });
});
