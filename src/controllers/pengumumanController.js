const mongoose   = require('mongoose');
const Cabang     = require('../models/Cabang');
const User       = require('../models/User');
const Pengumuman = require('../models/Pengumuman');
const { catatAktivitas } = require('../utils/aktivitas');
const { STAF, saringanUntuk, untukUser, kirimKeHP } = require('../utils/pengumuman');

const PERAN = ['owner', 'admin', 'karyawan'];
const MAKS_PER_HARI = 20;

const teks  = (v) => (typeof v === 'string' ? v.trim() : '');
const tolak = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const aman  = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// ── Penerima ────────────────────────────────────────────────────
exports.untukSaya = aman(async (req, res) => {
  res.json({ success: true, data: await untukUser(req.user) });
});

const tandai = async (req, tambahan) => {
  const saring = await saringanUntuk(req.user);
  if (!saring) return;
  await Pengumuman.updateMany(
    { $and: [saring, { 'dibaca.user': { $ne: req.user._id } }, tambahan] },
    { $push: { dibaca: { user: req.user._id, pada: new Date() } } },
    { timestamps: false },
  );
};
exports.baca = aman(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Pengumuman tidak ditemukan', 404);
  await tandai(req, { _id: req.params.id });
  res.json({ success: true });
});
exports.bacaSemua = aman(async (req, res) => {
  await tandai(req, {});
  res.json({ success: true });
});

// ── Pengirim (Owner / developer) ────────────────────────────────
exports.kirim = aman(async (req, res) => {
  const judul = teks(req.body.judul);
  const isi   = teks(req.body.isi);
  if (!judul || !isi) return tolak(res, 'Isi judul dan isi pengumuman dulu');
  if (judul.length > 100) return tolak(res, 'Judul maksimal 100 huruf');
  if (isi.length > 1000) return tolak(res, 'Isi maksimal 1000 huruf');

  const baru = { pengirim: req.user._id, judul, isi };
  if (req.user.role === 'owner') {
    baru.dari = 'owner';
    const pilih = Array.isArray(req.body.cabang) ? [...new Set(req.body.cabang.map(String))] : [];
    if (pilih.length) {
      if (!pilih.every(id => mongoose.isValidObjectId(id))) return tolak(res, 'Cabang tidak valid');
      const milik = await Cabang.countDocuments({ _id: { $in: pilih }, owner: req.user._id });
      if (milik !== pilih.length) return tolak(res, 'Cabang bukan milik Anda', 403);
    }
    baru.semuaCabang = !pilih.length;
    baru.cabang = pilih;
  } else {
    baru.dari = 'developer';
    const pilih = Array.isArray(req.body.peran) && req.body.peran.length ? [...new Set(req.body.peran)] : PERAN;
    if (!pilih.every(p => PERAN.includes(p))) return tolak(res, 'Penerima tidak valid');
    baru.peran = pilih;
    baru.versiApk = teks(req.body.versiApk);
    if (baru.versiApk && !/^\d{1,4}(\.\d{1,4}){1,2}$/.test(baru.versiApk)) return tolak(res, 'Versi ditulis seperti 1.2');
  }

  const sehari = await Pengumuman.countDocuments({ pengirim: req.user._id, 'khusus.0': { $exists: false }, createdAt: { $gte: new Date(Date.now() - 86400000) } });
  if (sehari >= MAKS_PER_HARI) return tolak(res, 'Pengumuman hari ini sudah terlalu banyak. Coba lagi besok.', 429);

  const data = await Pengumuman.create(baru);
  await catatAktivitas(req.user, `Pengumuman "${judul}" dikirim`);
  res.status(201).json({ success: true, data });
  // Notifikasi HP menyusul di belakang, supaya pengirim tidak menunggu.
  try { await kirimKeHP(data); } catch (err) { console.error('[pengumuman] gagal kirim ke HP:', err.message); }
});

exports.terkirim = aman(async (req, res) => {
  const owner = req.user.role === 'owner';
  const daftar = await Pengumuman.find(owner ? { dari: 'owner', pengirim: req.user._id, 'khusus.0': { $exists: false } } : { dari: 'developer' })
    .sort({ createdAt: -1 }).limit(50).lean();
  const cabang = owner ? await Cabang.find({ owner: req.user._id }).select('nama isActive').sort('nama').lean() : [];
  const users  = await User.find(owner
    ? { cabang: { $in: cabang.map(c => c._id) }, role: { $in: STAF }, isActive: true }
    : { role: { $in: PERAN }, isActive: true }).select('name role cabang createdAt').sort({ name: 1 }).lean();

  const data = daftar.map(({ dibaca, ...p }) => {
    const sudah = new Set(dibaca.map(d => String(d.user)));
    const idCabang = new Set((p.cabang || []).map(String));
    const tujuan = users.filter(u => u.createdAt <= p.createdAt && (owner
      ? p.semuaCabang || idCabang.has(String(u.cabang))
      : p.peran.includes(u.role)));
    const yangBaca = tujuan.filter(u => sudah.has(String(u._id)));
    return {
      ...p, jumlahTujuan: tujuan.length, jumlahBaca: yangBaca.length,
      ...(owner && {
        namaCabang: cabang.filter(c => idCabang.has(String(c._id))).map(c => c.nama),
        sudah: yangBaca.map(u => u.name),
        belum: tujuan.filter(u => !sudah.has(String(u._id))).map(u => u.name),
      }),
    };
  });
  // Cabang aktif untuk pilihan "Kirim ke" di halaman Owner.
  const pilihanCabang = cabang.filter(c => c.isActive !== false).map(c => ({ _id: c._id, nama: c.nama }));
  res.json({ success: true, data, cabang: pilihanCabang });
});

exports.hapus = aman(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Pengumuman tidak ditemukan', 404);
  const milik = req.user.role === 'owner' ? { dari: 'owner', pengirim: req.user._id } : { dari: 'developer' };
  const { deletedCount } = await Pengumuman.deleteOne({ _id: req.params.id, ...milik });
  if (!deletedCount) return tolak(res, 'Pengumuman tidak ditemukan', 404);
  res.json({ success: true });
});
