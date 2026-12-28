const mongoose = require('mongoose');
const Cabang   = require('../models/Cabang');
const KartuSim = require('../models/KartuSim');
const { hariIni, sisaHari, tandaTahap } = require('../utils/kartuSim');

const MAKS_KARTU = 30;
const gagal = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const untukLayar = (k) => ({
  _id: k._id, cabang: k.cabang, operator: k.operator, nomor: k.nomor, kegunaan: k.kegunaan, habis: k.habis,
  sisa: sisaHari(k.habis), terakhir: k.perpanjangan[k.perpanjangan.length - 1] || null,
});
const tanggalBenar = (t) => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t)
  && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t && t < '2100';

// Cabang yang boleh dilihat akun ini. Data toko, jadi superadmin tidak termasuk.
exports.batasi = async (req, res, next) => {
  try {
    const { role, cabang } = req.user;
    if (role === 'owner') {
      req.cabangKartu = (await Cabang.find({ owner: req.user._id }).select('_id').lean()).map(c => String(c._id));
      if (req.query.cabang) {
        if (!req.cabangKartu.includes(String(req.query.cabang))) return gagal(res, 'Cabang bukan milik Anda', 403);
        req.cabangKartu = [String(req.query.cabang)];
      }
    } else if (['admin', 'karyawan'].includes(role) && cabang) req.cabangKartu = [String(cabang._id || cabang)];
    else return gagal(res, 'Akses ditolak', 403);
    if (req.params.id && !mongoose.isValidObjectId(req.params.id)) return gagal(res, 'Kartu tidak ditemukan', 404);
    next();
  } catch (err) { next(err); }
};

exports.daftar = async (req, res, next) => {
  try {
    const kartu = await KartuSim.find({ cabang: { $in: req.cabangKartu } }).sort({ habis: 1, _id: 1 }).lean();
    res.json({ success: true, data: kartu.map(untukLayar) });
  } catch (err) { next(err); }
};

function bacaIsian(body) {
  const teks = (v) => (typeof v === 'string' ? v.trim() : '');
  const d = { operator: teks(body.operator), nomor: teks(body.nomor), kegunaan: teks(body.kegunaan), habis: body.habis };
  if (!d.operator || d.operator.length > 30) return { salah: 'Pilih operatornya' };
  if (!/^\+?[\d\s-]{8,20}$/.test(d.nomor)) return { salah: 'Nomor kartu tidak valid' };
  if (d.kegunaan.length > 60) return { salah: 'Kegunaan paling panjang 60 huruf' };
  if (!tanggalBenar(d.habis)) return { salah: 'Isi tanggal habis masa aktifnya' };
  return { d };
}

exports.tambah = async (req, res, next) => {
  try {
    if (!req.query.cabang) return gagal(res, 'Pilih cabang terlebih dahulu');
    const { d, salah } = bacaIsian(req.body);
    if (salah) return gagal(res, salah);
    const cabang = req.cabangKartu[0];
    if (await KartuSim.countDocuments({ cabang }) >= MAKS_KARTU) return gagal(res, `Paling banyak ${MAKS_KARTU} kartu per cabang`);
    // Owner baru saja mengisi tanggalnya, jadi tahap yang sekarang tidak perlu dikabarkan lagi.
    const k = await KartuSim.create({ ...d, cabang, dikabari: tandaTahap(d.habis) });
    res.status(201).json({ success: true, data: untukLayar(k) });
  } catch (err) { next(err); }
};

exports.ubah = async (req, res, next) => {
  try {
    const { d, salah } = bacaIsian(req.body);
    if (salah) return gagal(res, salah);
    const k = await KartuSim.findOneAndUpdate({ _id: req.params.id, cabang: { $in: req.cabangKartu } }, { $set: { ...d, dikabari: tandaTahap(d.habis) } }, { new: true });
    if (!k) return gagal(res, 'Kartu tidak ditemukan', 404);
    res.json({ success: true, data: untukLayar(k) });
  } catch (err) { next(err); }
};

// body: { dari, sampai } ; `dari` = tanggal habis yang tampil di layar, supaya dua orang tidak saling menimpa.
exports.perpanjang = async (req, res, next) => {
  try {
    const { dari, sampai } = req.body;
    if (!tanggalBenar(sampai) || !tanggalBenar(dari)) return gagal(res, 'Isi tanggal habis yang baru');
    if (sampai <= dari) return gagal(res, 'Tanggal baru harus sesudah tanggal yang lama');
    if (sampai < hariIni()) return gagal(res, 'Tanggal baru sudah lewat');
    const cari = { _id: req.params.id, cabang: { $in: req.cabangKartu } };
    const k = await KartuSim.findOneAndUpdate({ ...cari, habis: dari }, {
      $set: { habis: sampai, dikabari: tandaTahap(sampai) },
      $push: { perpanjangan: { $each: [{ oleh: req.user.name, pada: new Date(), dari, sampai }], $slice: -20 } },
    }, { new: true });
    if (k) return res.json({ success: true, data: untukLayar(k) });
    if (await KartuSim.exists(cari)) return gagal(res, 'Kartu ini baru saja diubah orang lain. Tanggalnya sudah dimuat ulang.', 409);
    return gagal(res, 'Kartu tidak ditemukan', 404);
  } catch (err) { next(err); }
};

exports.hapus = async (req, res, next) => {
  try {
    const r = await KartuSim.deleteOne({ _id: req.params.id, cabang: { $in: req.cabangKartu } });
    if (!r.deletedCount) return gagal(res, 'Kartu tidak ditemukan', 404);
    res.json({ success: true });
  } catch (err) { next(err); }
};
