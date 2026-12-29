const User = require('../models/User');
const { ShiftCabang, JadwalMinggu, JAM } = require('../models/Jadwal');
const J = require('../utils/jadwal');

const MAKS_SHIFT = 8;
const gagal = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const idCabang = (req) => req.user.cabang?._id || req.user.cabang;
const stafCabang = (cabang) => User.find({ cabang, role: { $in: J.STAF }, isActive: true }).select('name role').sort('name').lean();

// Senin dari tanggal yang diminta, atau minggu ini. null = tanggalnya tidak masuk akal.
function bacaMinggu(v) {
  if (!v) return J.seninDari(J.tanggalWIB());
  if (typeof v !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) return null;
  return J.seninDari(v);
}

async function susun(req, minggu) {
  const cabang = idCabang(req);
  const [shift, catatan, staf] = await Promise.all([J.shiftCabang(cabang), J.berlaku(cabang, minggu), stafCabang(cabang)]);
  const kenal = new Set(['libur', ...shift.map(s => String(s._id))]);
  const isi = Object.fromEntries(staf.map(u => {
    const h = catatan?.isi?.[String(u._id)] || {};
    return [String(u._id), Array.from({ length: 7 }, (_, i) => (kenal.has(h[i]) ? h[i] : ''))]; // shift yang sudah dihapus = belum diatur
  }));
  return { minggu, mingguIni: J.seninDari(J.tanggalWIB()), dari: catatan?.minggu || null, shift, karyawan: staf, isi, absen: req.fitur.absen };
}

exports.baca = async (req, res, next) => {
  try {
    const minggu = bacaMinggu(req.query.minggu);
    if (!minggu) return gagal(res, 'Minggu tidak valid');
    res.json({ success: true, data: await susun(req, minggu) });
  } catch (err) { next(err); }
};

// body: { minggu, ubah: [{ user, hari: 0-6, nilai: <idShift> | 'libur' | '' }] }. Hanya kotak yang berubah,
// supaya Owner dan admin yang mengatur bersamaan tidak saling menimpa.
exports.simpan = async (req, res, next) => {
  try {
    const cabang = idCabang(req);
    const minggu = bacaMinggu(req.body.minggu);
    const { ubah } = req.body;
    const mingguIni = J.seninDari(J.tanggalWIB());
    if (!minggu || !Array.isArray(ubah) || !ubah.length || ubah.length > 1000) return gagal(res, 'Jadwal tidak valid');
    if (minggu < mingguIni) return gagal(res, 'Minggu yang sudah lewat tidak bisa diubah');
    if (minggu > J.tambahHari(mingguIni, 371)) return gagal(res, 'Jadwal paling jauh satu tahun ke depan');
    const [shift, staf] = await Promise.all([J.shiftCabang(cabang), stafCabang(cabang)]);
    const boleh = new Set(['', 'libur', ...shift.map(s => String(s._id))]);
    const orang = new Set(staf.map(u => String(u._id)));
    const set = {}, unset = {};
    for (const u of ubah) {
      if (!Number.isInteger(u?.hari) || u.hari < 0 || u.hari > 6) return gagal(res, 'Hari tidak valid');
      if (!orang.has(u.user)) return gagal(res, 'Karyawan sudah tidak ada di cabang ini. Muat ulang halamannya.');
      if (!boleh.has(u.nilai)) return gagal(res, 'Shift sudah dihapus Owner. Muat ulang halamannya.');
      const letak = `isi.${u.user}.${u.hari}`;
      delete set[letak]; delete unset[letak];
      if (u.nilai) set[letak] = u.nilai; else unset[letak] = '';
    }
    // Minggu yang selama ini mengikuti minggu sebelumnya disalin dulu, baru diubah.
    const asal = await J.berlaku(cabang, minggu);
    if (asal?.minggu !== minggu) {
      try { await JadwalMinggu.create({ cabang, minggu, isi: asal?.isi || {} }); } catch (err) { if (err.code !== 11000) throw err; }
    }
    await JadwalMinggu.updateOne({ cabang, minggu }, {
      $set: { ...set, diubahOleh: req.user._id }, ...(Object.keys(unset).length && { $unset: unset }),
    });
    res.json({ success: true, data: await susun(req, minggu) });
  } catch (err) { next(err); }
};

// body: { shift: [{ _id?, nama, mulai, selesai }] }. Khusus Owner.
exports.simpanShift = async (req, res, next) => {
  try {
    const cabang = idCabang(req);
    const { shift } = req.body;
    if (!Array.isArray(shift) || shift.length > MAKS_SHIFT) return gagal(res, `Paling banyak ${MAKS_SHIFT} shift`);
    const semula = await J.shiftCabang(cabang);
    const lama = new Set(semula.map(s => String(s._id)));
    const baru = [], nama = new Set();
    for (const s of shift) {
      const n = typeof s?.nama === 'string' ? s.nama.trim() : '';
      if (!n || n.length > 20) return gagal(res, 'Nama shift wajib diisi, paling panjang 20 huruf');
      if (nama.has(n.toLowerCase())) return gagal(res, `Nama shift "${n}" dipakai dua kali`);
      if (!JAM.test(s.mulai) || !JAM.test(s.selesai)) return gagal(res, `Jam shift ${n} belum lengkap`);
      if (s.mulai === s.selesai) return gagal(res, `Jam mulai dan selesai shift ${n} tidak boleh sama`);
      nama.add(n.toLowerCase());
      baru.push({ ...(lama.has(String(s._id)) && { _id: s._id }), nama: n, mulai: s.mulai, selesai: s.selesai });
    }
    const tetap = new Set(baru.map(s => String(s._id)));
    const dihapus = semula.filter(s => !tetap.has(String(s._id))).map(s => ({ ...s, sampai: J.tanggalWIB() }));
    await ShiftCabang.updateOne({ cabang }, { $set: { shift: baru }, ...(dihapus.length && { $push: { dihapus: { $each: dihapus } } }) }, { upsert: true, runValidators: true });
    const minggu = bacaMinggu(req.body.minggu) || bacaMinggu();
    res.json({ success: true, data: await susun(req, minggu) });
  } catch (err) { next(err); }
};

// Jadwal milik yang login, 7 hari mulai hari ini. ingat = shift yang lupa diabsen, atau null.
exports.saya = async (req, res, next) => {
  try {
    const cabang = idCabang(req);
    const id = String(req.user._id);
    const hariIni = J.tanggalWIB();
    const minggu = J.seninDari(hariIni);
    const [shift, ini, depan] = await Promise.all([J.shiftCabang(cabang), J.berlaku(cabang, minggu), J.berlaku(cabang, J.tambahHari(minggu, 7))]);
    const hari = Array.from({ length: 7 }, (_, i) => {
      const tanggal = J.tambahHari(hariIni, i);
      const nilai = (J.seninDari(tanggal) === minggu ? ini : depan)?.isi?.[id]?.[J.hariKe(tanggal)];
      const urutan = shift.findIndex(s => String(s._id) === nilai); // menentukan warnanya, sama dengan di tabel
      return { tanggal, libur: nilai === 'libur', shift: urutan < 0 ? null : { ...shift[urutan], urutan } };
    });
    const ingat = await J.lupaAbsen(req.user._id, cabang, hari[0].shift);
    res.json({ success: true, data: { ada: hari.some(h => h.libur || h.shift), hari, ingat } });
  } catch (err) { next(err); }
};
