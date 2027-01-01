// Saklar fitur per cabang dan izin admin/karyawan, diatur Owner di menu Fitur & Izin.
// Mematikan saklar hanya menutup pemakaian baru; datanya tidak pernah dihapus.
const Cabang = require('../models/Cabang');
const PengaturanFitur = require('../models/PengaturanFitur');
const ServiceTransaction = require('../models/ServiceTransaction');
const Transaction = require('../models/Transaction');
const { Settings } = require('../models/index');

const FITUR = ['produk', 'plus', 'shift', 'grosir', 'hutang', 'poin', 'servis', 'absen', 'servisGabung'];
// Yang belum pernah diatur dianggap menyala, kecuali yang disebut di sini.
const BAWAAN_MATI = ['servisGabung'];
const bawaanFitur = () => Object.fromEntries(FITUR.map(k => [k, !BAWAAN_MATI.includes(k)]));
// Izin yang tidak disebut untuk suatu peran tidak pernah bisa diberikan ke peran itu.
const IZIN_BAWAAN = {
  admin:    { laba: false, modal: false, koreksi: false, batal: true, edit: true, transfer: false, jadwal: false },
  karyawan: { modal: false, batal: false, edit: false },
};
const NAMA_IZIN = ['laba', 'modal', 'koreksi', 'batal', 'edit', 'transfer', 'jadwal'];
const isiSemua = (daftar, nilai) => Object.fromEntries(daftar.map(k => [k, nilai]));
const WIB = 7 * 36e5;

// poinLama: saklar poin yang dulu ada di Pengaturan cabang, berlaku sampai Owner mengaturnya di sini.
function statusCabang(aturan, cabangId, poinLama = true) {
  const id = String(cabangId);
  const hasil = {};
  for (const k of FITUR) {
    const a = aturan?.fitur?.[k];
    hasil[k] = a ? a.nyala !== (a.kecuali || []).includes(id) : (k === 'poin' ? poinLama : !BAWAAN_MATI.includes(k));
  }
  // Uang plus dipakai menutup stok minus saat closing produk, jadi selama itu menyala tetap dipisah.
  hasil.plus = hasil.plus || hasil.produk;
  return hasil;
}

async function poinLamaCabang(ids) {
  const mati = await Settings.find({ cabang: { $in: ids }, 'pointSettings.enabled': false }).select('cabang').lean();
  const set = new Set(mati.map(s => String(s.cabang)));
  return (id) => !set.has(String(id));
}

function izinPeran(aturan, role) {
  const bawaan = IZIN_BAWAAN[role];
  if (!bawaan) return isiSemua(NAMA_IZIN, true); // owner & superadmin
  const hasil = isiSemua(NAMA_IZIN, false);
  for (const k of Object.keys(bawaan)) hasil[k] = aturan?.izin?.[role]?.[k] ?? bawaan[k];
  return hasil;
}

// Fitur satu cabang + izin satu peran di cabang itu.
async function bacaCabang(cabangId, role) {
  const cabang = cabangId && await Cabang.findById(cabangId).select('owner').lean();
  // Cabang tanpa owner tidak punya orang yang bisa menyalakan izin, jadi dibiarkan seperti dulu.
  if (!cabang?.owner) {
    const izin = izinPeran(null, role);
    if (role === 'admin') Object.assign(izin, isiSemua(NAMA_IZIN, true), { transfer: false, jadwal: false }); // tanpa owner tidak ada cabang lain, dan tidak ada yang mengatur jam shift
    if (role === 'karyawan') Object.assign(izin, { modal: true, batal: true, edit: true });
    return { fitur: bawaanFitur(), izin };
  }
  const [aturan, poinLama] = await Promise.all([
    PengaturanFitur.findOne({ owner: cabang.owner }).lean(), poinLamaCabang([cabang._id]),
  ]);
  return { fitur: statusCabang(aturan, cabang._id, poinLama(cabang._id)), izin: izinPeran(aturan, role) };
}

// Pekerjaan lama yang masih harus dituntaskan walaupun fiturnya mati, per cabang.
async function sisaPekerjaan(ids) {
  const hitung = (rows) => Object.fromEntries(rows.map(r => [String(r._id), r.n]));
  const [servis, hutang] = await Promise.all([
    ServiceTransaction.aggregate([
      { $match: { cabang: { $in: ids }, status: { $nin: ['diambil', 'batal'] }, isVoid: { $ne: true }, isArchived: { $ne: true } } },
      { $group: { _id: '$cabang', n: { $sum: 1 } } }]),
    Transaction.aggregate([
      { $match: { cabang: { $in: ids }, paymentMethod: 'hutang', paymentStatus: 'hutang', isVoid: false } },
      { $group: { _id: '$cabang', n: { $sum: 1 } } }]),
  ]);
  return { servis: hitung(servis), hutang: hitung(hutang) };
}

// Dikirim bersama data login supaya aplikasi tahu menu mana yang tampil.
async function untukUser(user) {
  if (user.role === 'owner') {
    const cabangs = await Cabang.find({ owner: user._id }).select('_id').lean();
    const ids = cabangs.map(c => c._id);
    const [aturan, poinLama, sisa] = await Promise.all([
      PengaturanFitur.findOne({ owner: user._id }).lean(), poinLamaCabang(ids), sisaPekerjaan(ids),
    ]);
    const fiturCabang = Object.fromEntries(ids.map(id => [String(id), {
      fitur: statusCabang(aturan, id, poinLama(id)),
      sisa: { servis: sisa.servis[id] || 0, hutang: sisa.hutang[id] || 0 },
    }]));
    const semua = Object.values(fiturCabang);
    return {
      fitur: semua.length ? Object.fromEntries(FITUR.map(k => [k, semua.some(c => c.fitur[k])])) : bawaanFitur(),
      sisa: { servis: semua.reduce((t, c) => t + c.sisa.servis, 0), hutang: semua.reduce((t, c) => t + c.sisa.hutang, 0) },
      izin: izinPeran(null, 'owner'), fiturCabang,
    };
  }
  const cabangId = user.cabang?._id || user.cabang;
  if (user.role === 'superadmin' || !cabangId) return { fitur: bawaanFitur(), izin: izinPeran(null, user.role), sisa: { servis: 0, hutang: 0 } };
  const hasil = await bacaCabang(cabangId, user.role);
  const perlu = !hasil.fitur.servis || !hasil.fitur.hutang;
  const sisa = perlu ? await sisaPekerjaan([(await Cabang.findById(cabangId).select('_id').lean())._id]) : { servis: {}, hutang: {} };
  return { ...hasil, sisa: { servis: sisa.servis[cabangId] || 0, hutang: sisa.hutang[cabangId] || 0 } };
}

// ── Penjaga di route. Pasang muatFitur setelah cabangFilterWithOwner. ──
const muatFitur = async (req, res, next) => {
  try {
    const hasil = await bacaCabang(req.user.cabang?._id || req.user.cabang, req.user.role);
    req.fitur = hasil.fitur;
    req.izin = hasil.izin;
    next();
  } catch (err) { next(err); }
};
const PESAN_FITUR = {
  produk: 'Closing produk sedang dimatikan Owner',
  hutang: 'Utang baru sedang ditutup Owner. Pilih cara bayar lain.',
  grosir: 'Mode grosir sedang dimatikan Owner',
  poin:   'Poin member sedang dimatikan Owner',
  servis: 'Servis baru sedang ditutup Owner',
  absen:  'Absen sedang dimatikan Owner',
};
const PESAN_IZIN = {
  laba:    'Laporan laba hanya untuk Owner. Minta Owner menyalakan izinnya.',
  modal:   'Harga modal hanya untuk Owner. Minta Owner menyalakan izinnya.',
  koreksi: 'Koreksi saldo hanya untuk Owner. Minta Owner menyalakan izinnya.',
  batal:   'Anda belum diizinkan membatalkan transaksi. Minta admin atau Owner.',
  edit:    'Anda belum diizinkan mengubah transaksi. Minta admin atau Owner.',
  jadwal:  'Jadwal hanya diatur Owner. Minta Owner menyalakan izinnya.',
};
const tolak = (res, message) => res.status(403).json({ success: false, message });
const wajibFitur = (k) => (req, res, next) => (req.fitur[k] ? next() : tolak(res, PESAN_FITUR[k]));
const wajibIzin  = (k) => (req, res, next) => (req.izin[k] ? next() : tolak(res, PESAN_IZIN[k]));

// Menolkan angka laba / modal di jawaban server. Ditolkan, bukan dihapus, supaya APK lama tidak galat.
// Modal produk digital tidak ikut: layar kasir memakainya untuk mengurangi saldo.
const LABA = new Set(['profit', 'totalProfit', 'laba', 'totalLaba', 'labaKotor', 'labaBersih', 'salesProfit', 'netProfit', 'fisikLaba', 'digitalLaba']);
const MODAL = new Set(['purchasePrice', 'currentPurchasePrice', 'modalAmount']);
const BARANG = new Set(['fisik', 'masuk', 'keluar', 'penyesuaian', 'adjustment']);
function bersihkan(v, izin, barang) {
  if (Array.isArray(v)) return v.forEach(x => bersihkan(x, izin, barang));
  if (!v || typeof v !== 'object') return undefined;
  const fisik = barang || BARANG.has(v.type);
  if (!izin.laba) delete v.minusSejak; // adanya kolom ini sudah memberi tahu bahwa transaksinya rugi
  // Peringatan "harga di bawah modal" di kasir tetap jalan tanpa membuka angka modalnya.
  if (!izin.modal && v.type === 'fisik' && v.currentPurchasePrice > 0) {
    v.rugiEcer = v.sellPrice < v.currentPurchasePrice;
    v.rugiGrosir = v.hargaGrosir > 0 && v.hargaGrosir < v.currentPurchasePrice;
  }
  for (const k of Object.keys(v)) {
    if (typeof v[k] === 'number') {
      if ((!izin.laba && LABA.has(k)) || (!izin.modal && fisik && MODAL.has(k))) v[k] = 0;
    } else if (k === 'notes' && !izin.modal && fisik && typeof v[k] === 'string') {
      v[k] = v[k].replace(/\s*\|?\s*Modal: Rp [\d.,]+/g, '');
    } else bersihkan(v[k], izin, fisik && k === 'stockBatches');
  }
  return undefined;
}
const saringAngka = (req, res, next) => {
  const izin = req.izin;
  if (izin.laba && izin.modal) return next();
  // Saat input belanja, modal lama perlu terlihat untuk dibandingkan (keputusan pemilik).
  const pakai = req.query.untuk === 'belanja' ? { ...izin, modal: true } : izin;
  const kirim = res.json.bind(res);
  res.json = (isi) => {
    const salinan = JSON.parse(JSON.stringify(isi));
    bersihkan(salinan, pakai, false);
    return kirim(salinan);
  };
  return next();
};

const hariWIB = (d) => new Date(new Date(d).getTime() + WIB).toISOString().slice(0, 10);

// Absen pernah mati di rentang itu. Mati lalu nyala di hari yang sama tidak dihitung.
const absenPernahMati = (riwayat, cabangId, mulai, akhir) => (riwayat || []).some(r =>
  String(r.cabang) === String(cabangId) && r.mati < akhir && (!r.nyala || r.nyala > mulai)
  && !(r.nyala && hariWIB(r.mati) === hariWIB(r.nyala)));

module.exports = {
  FITUR, BAWAAN_MATI, IZIN_BAWAAN, statusCabang, poinLamaCabang, izinPeran, bacaCabang, sisaPekerjaan, untukUser,
  muatFitur, wajibFitur, wajibIzin, saringAngka, tolak, PESAN_FITUR, PESAN_IZIN, hariWIB, absenPernahMati,
};
