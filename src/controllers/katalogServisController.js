const mongoose = require('mongoose');
const KatalogServis = require('../models/KatalogServis');
const awal = require('../data/katalogServisAwal');

const rapikan = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');
const tolak = (res, message, status = 400) => res.status(status).json({ success: false, message });
const buatDoc = (jenis, merek, nama, urut) => ({
  jenis, merek: jenis === 'tipe' ? merek : '', nama, urut, kunci: KatalogServis.buatKunci(jenis, merek, nama),
});

// GET /api/katalog-servis — semua akun yang login
exports.daftar = async (req, res) => {
  try {
    const semua = await KatalogServis.find().sort({ urut: 1, _id: 1 }).select('jenis merek nama').lean();
    res.json({ success: true, data: {
      tipe:      semua.filter(k => k.jenis === 'tipe'),
      kerusakan: semua.filter(k => k.jenis === 'kerusakan'),
    } });
  } catch (err) { tolak(res, err.message, 500); }
};

// POST /api/katalog-servis — { jenis, merek, nama: [..] }. Nama yang sudah ada dilewati.
exports.tambah = async (req, res) => {
  try {
    const { jenis } = req.body;
    if (!['tipe', 'kerusakan'].includes(jenis)) return tolak(res, 'Jenis tidak valid');
    let merek = rapikan(req.body.merek);
    if (jenis === 'tipe' && !merek) return tolak(res, 'Merek wajib diisi');
    if (merek.length > 30) return tolak(res, 'Nama merek terlalu panjang');
    const nama = [...new Set((Array.isArray(req.body.nama) ? req.body.nama : [req.body.nama]).map(rapikan).filter(Boolean))];
    if (!nama.length) return tolak(res, 'Nama wajib diisi');
    if (nama.length > 100) return tolak(res, 'Maksimal 100 nama sekali tambah');
    if (nama.some(n => n.length > 60)) return tolak(res, 'Nama maksimal 60 huruf');

    const semua = await KatalogServis.find().select('jenis merek kunci urut').lean();
    // "oppo" ikut penulisan merek yang sudah ada supaya tidak jadi dua merek
    if (jenis === 'tipe') merek = semua.find(k => k.jenis === 'tipe' && k.merek.toLowerCase() === merek.toLowerCase())?.merek || merek;
    const ada = new Set(semua.map(k => k.kunci));
    let urut = Math.max(0, ...semua.map(k => k.urut || 0));
    const baru = [];
    for (const n of nama) {
      const doc = buatDoc(jenis, merek, n, urut + 1);
      if (ada.has(doc.kunci)) continue;
      ada.add(doc.kunci); baru.push(doc); urut += 1;
    }
    if (!baru.length) return tolak(res, 'Semua nama itu sudah ada di katalog');
    await KatalogServis.insertMany(baru);
    res.status(201).json({ success: true, data: { ditambah: baru.length, dilewati: nama.length - baru.length } });
  } catch (err) {
    if (err.code === 11000) return tolak(res, 'Nama itu sudah ada di katalog');
    tolak(res, err.message, 500);
  }
};

// POST /api/katalog-servis/awal — hanya saat katalog masih kosong
exports.isiAwal = async (req, res) => {
  try {
    if (await KatalogServis.exists({})) return tolak(res, 'Katalog sudah berisi');
    let urut = 0;
    const docs = [
      ...Object.entries(awal.TIPE).flatMap(([merek, daftar]) => daftar.map(n => buatDoc('tipe', merek, n, ++urut))),
      ...awal.KERUSAKAN.map(n => buatDoc('kerusakan', '', n, ++urut)),
    ];
    await KatalogServis.insertMany(docs);
    res.status(201).json({ success: true, data: { ditambah: docs.length } });
  } catch (err) {
    if (err.code === 11000) return tolak(res, 'Katalog sudah berisi');
    tolak(res, err.message, 500);
  }
};

// PUT /api/katalog-servis/:id — ganti nama
exports.ubah = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Data tidak ditemukan', 404);
    const doc = await KatalogServis.findById(req.params.id);
    if (!doc) return tolak(res, 'Data tidak ditemukan', 404);
    const nama = rapikan(req.body.nama);
    if (!nama) return tolak(res, 'Nama wajib diisi');
    if (nama.length > 60) return tolak(res, 'Nama maksimal 60 huruf');
    doc.nama = nama;
    doc.kunci = KatalogServis.buatKunci(doc.jenis, doc.merek, nama);
    await doc.save();
    res.json({ success: true, data: doc });
  } catch (err) {
    if (err.code === 11000) return tolak(res, 'Nama itu sudah ada di katalog');
    tolak(res, err.message, 500);
  }
};

// DELETE /api/katalog-servis/:id — harga yang sudah diisi toko tidak tersentuh
exports.hapus = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Data tidak ditemukan', 404);
    const doc = await KatalogServis.findByIdAndDelete(req.params.id);
    if (!doc) return tolak(res, 'Data tidak ditemukan', 404);
    res.json({ success: true, message: 'Dihapus dari katalog' });
  } catch (err) { tolak(res, err.message, 500); }
};
