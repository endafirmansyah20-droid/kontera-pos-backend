const mongoose = require('mongoose');
const Cabang = require('../models/Cabang');
const Product = require('../models/Product');
const KategoriProduk = require('../models/KategoriProduk');
const TransferCabang = require('../models/TransferCabang');
const { TERPAKAI, kunciKategori, idOwner } = require('../utils/kategoriProduk');

const MAKS = 50;
const tolak = (status, message) => { throw Object.assign(new Error(message), { status }); };
const jalan = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Kategori itu sudah ada' });
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

function rapikan(nama) {
  if (typeof nama !== 'string') tolak(400, 'Tulis nama kategorinya');
  const n = nama.trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 30) tolak(400, 'Nama kategori 2 sampai 30 huruf');
  if (!/\p{L}/u.test(n)) tolak(400, 'Nama kategori harus ada hurufnya');
  if (TERPAKAI.has(kunciKategori(n))) tolak(400, `"${n}" sudah dipakai aplikasi, pilih nama lain`);
  return n;
}
async function milikku(req) {
  const k = mongoose.isValidObjectId(req.params.id)
    && await KategoriProduk.findOne({ _id: req.params.id, owner: req.user._id });
  return k || tolak(404, 'Kategori tidak ditemukan');
}
const cabangOwner = (owner) => Cabang.find({ owner }).distinct('_id');

// GET / : owner juga mendapat jumlah produk yang memakainya
exports.daftar = jalan(async (req, res) => {
  const owner = await idOwner(req.user);
  if (!owner) return res.json({ success: true, data: [] });
  const data = await KategoriProduk.find({ owner }).sort('kunci').select('nama').lean();
  if (req.user.role === 'owner' && data.length) {
    const hitung = await Product.aggregate([
      { $match: { cabang: { $in: await cabangOwner(owner) }, category: { $in: data.map(k => k.nama) } } },
      { $group: { _id: '$category', n: { $sum: 1 } } },
    ]);
    data.forEach(k => { k.jumlah = hitung.find(h => h._id === k.nama)?.n || 0; });
  }
  res.json({ success: true, data });
});

exports.tambah = jalan(async (req, res) => {
  const nama = rapikan(req.body.nama);
  if (await KategoriProduk.countDocuments({ owner: req.user._id }) >= MAKS) tolak(400, `Paling banyak ${MAKS} kategori`);
  const k = await KategoriProduk.create({ owner: req.user._id, nama, kunci: kunciKategori(nama) });
  res.status(201).json({ success: true, data: { _id: k._id, nama: k.nama, jumlah: 0 } });
});

// Mengganti nama ikut mengubah produk di semua cabang dan kiriman yang belum diterima.
// Penjualan yang sudah terjadi tetap memakai nama lama.
exports.ubah = jalan(async (req, res) => {
  const nama = rapikan(req.body.nama);
  const k = await milikku(req);
  const cabang = await cabangOwner(req.user._id);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await KategoriProduk.updateOne({ _id: k._id }, { $set: { nama, kunci: kunciKategori(nama) } }, { session });
      await Product.updateMany({ cabang: { $in: cabang }, category: k.nama }, { $set: { category: nama } }, { session });
      await TransferCabang.updateMany(
        { owner: req.user._id, status: 'dikirim', 'items.salinan.category': k.nama },
        { $set: { 'items.$[i].salinan.category': nama } },
        { arrayFilters: [{ 'i.salinan.category': k.nama }], session });
    });
  } finally { session.endSession(); }
  res.json({ success: true, data: { _id: k._id, nama } });
});

exports.hapus = jalan(async (req, res) => {
  const k = await milikku(req);
  const [produk, dikirim] = await Promise.all([
    Product.countDocuments({ cabang: { $in: await cabangOwner(req.user._id) }, category: k.nama }),
    TransferCabang.countDocuments({ owner: req.user._id, status: 'dikirim', 'items.salinan.category': k.nama }),
  ]);
  if (produk) tolak(409, `Masih dipakai ${produk} produk. Pindahkan dulu ke kategori lain.`);
  if (dikirim) tolak(409, 'Masih ada kiriman antar cabang dengan kategori ini yang belum diterima');
  await k.deleteOne();
  res.json({ success: true, message: 'Kategori dihapus' });
});
