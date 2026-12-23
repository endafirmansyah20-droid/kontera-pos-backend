const mongoose    = require('mongoose');
const KritikSaran = require('../models/KritikSaran');
const Cabang      = require('../models/Cabang');

const JENIS  = ['saran', 'kritik', 'masalah'];
const STATUS = ['baru', 'diproses', 'selesai'];
const MAKS_ISI = 2000;
const MAKS_PER_HARI = 20;

const teks  = (v) => (typeof v === 'string' ? v.trim() : '');
const tolak = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const aman  = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// ── Owner ───────────────────────────────────────────────────────
exports.kirim = aman(async (req, res) => {
  const isi = teks(req.body.isi);
  if (!JENIS.includes(req.body.jenis)) return tolak(res, 'Pilih jenis pesan');
  if (!isi) return tolak(res, 'Isi pesan dulu');
  if (isi.length > MAKS_ISI) return tolak(res, `Pesan maksimal ${MAKS_ISI} huruf`);
  const sehari = await KritikSaran.countDocuments({ owner: req.user._id, createdAt: { $gte: new Date(Date.now() - 86400000) } });
  if (sehari >= MAKS_PER_HARI) return tolak(res, 'Pesan hari ini sudah terlalu banyak. Coba lagi besok.', 429);
  const data = await KritikSaran.create({ owner: req.user._id, jenis: req.body.jenis, isi });
  res.status(201).json({ success: true, data });
});

exports.milikSaya = aman(async (req, res) => {
  const data = await KritikSaran.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ success: true, data });
});

exports.tandaiDibaca = aman(async (req, res) => {
  await KritikSaran.updateMany({ owner: req.user._id, balasanDibaca: false }, { $set: { balasanDibaca: true } });
  res.json({ success: true });
});

// Angka merah di menu. Owner: balasan yang belum dilihat. Super Admin: pesan yang belum dibalas.
exports.jumlah = aman(async (req, res) => {
  const filter = req.user.role === 'owner' ? { owner: req.user._id, balasanDibaca: false }
    : req.user.role === 'superadmin' ? { status: { $ne: 'selesai' }, balasan: '' } : null;
  if (!filter) return tolak(res, 'Tidak ada akses', 403);
  res.json({ success: true, jumlah: await KritikSaran.countDocuments(filter) });
});

// ── Super Admin ─────────────────────────────────────────────────
exports.semua = aman(async (req, res) => {
  const pesan = await KritikSaran.find().sort({ createdAt: -1 }).limit(500).populate('owner', 'name username').lean();
  const cabangs = await Cabang.find({ owner: { $in: pesan.map(p => p.owner?._id).filter(Boolean) } }).select('nama owner').lean();
  const data = pesan.map(p => ({
    ...p, cabang: cabangs.filter(c => String(c.owner) === String(p.owner?._id)).map(c => c.nama),
  }));
  res.json({ success: true, data });
});

exports.tanggapi = aman(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Pesan tidak ditemukan', 404);
  const ubah = {};
  if (req.body.balasan !== undefined) {
    const balasan = teks(req.body.balasan);
    if (!balasan) return tolak(res, 'Isi balasan dulu');
    if (balasan.length > MAKS_ISI) return tolak(res, `Balasan maksimal ${MAKS_ISI} huruf`);
    Object.assign(ubah, { balasan, dibalasPada: new Date(), balasanDibaca: false, status: 'selesai' });
  }
  if (req.body.status !== undefined) {
    if (!STATUS.includes(req.body.status)) return tolak(res, 'Status tidak valid');
    ubah.status = req.body.status;
  }
  if (!Object.keys(ubah).length) return tolak(res, 'Tidak ada yang diubah');
  const data = await KritikSaran.findByIdAndUpdate(req.params.id, { $set: ubah }, { new: true });
  if (!data) return tolak(res, 'Pesan tidak ditemukan', 404);
  res.json({ success: true, data });
});
