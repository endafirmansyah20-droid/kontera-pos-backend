const Cabang         = require('../models/Cabang');
const User           = require('../models/User');
const Pengumuman     = require('../models/Pengumuman');
const PerangkatNotif = require('../models/PerangkatNotif');
const { ambilPengirim } = require('./kirimNotif');

const MASA_TAMPIL_MS = 90 * 24 * 60 * 60 * 1000;
const STAF = ['admin', 'karyawan'];
const SEKALI_KIRIM = 20;

// Filter pengumuman yang boleh dilihat akun ini. null = akun ini tidak menerima pengumuman.
async function saringanUntuk(user) {
  // Akun baru tidak dibanjiri pengumuman dari sebelum akunnya dibuat.
  const sejak = new Date(Math.max(Date.now() - MASA_TAMPIL_MS, new Date(user.createdAt || 0).getTime()));
  const dariDeveloper = { dari: 'developer', peran: user.role };
  if (user.role === 'owner') return { ...dariDeveloper, createdAt: { $gte: sejak } };
  if (!STAF.includes(user.role)) return null;

  const pilihan = [dariDeveloper];
  const cabangId = user.cabang?._id || user.cabang;
  const cabang = cabangId && await Cabang.findById(cabangId).select('owner').lean();
  if (cabang?.owner) {
    pilihan.push({ dari: 'owner', pengirim: cabang.owner, $or: [{ semuaCabang: true }, { cabang: cabang._id }, { khusus: user._id }] });
  }
  return { createdAt: { $gte: sejak }, $or: pilihan };
}

async function untukUser(user) {
  const saring = await saringanUntuk(user);
  if (!saring) return [];
  const daftar = await Pengumuman.find(saring).sort({ createdAt: -1 }).limit(50).lean();
  const id = String(user._id);
  return daftar.map(p => ({
    _id: p._id, dari: p.dari, judul: p.judul, isi: p.isi, versiApk: p.versiApk, createdAt: p.createdAt,
    dibaca: p.dibaca.some(d => String(d.user) === id),
  }));
}

async function penerima(p) {
  if (p.dari === 'developer') return User.find({ role: { $in: p.peran }, isActive: true }).select('_id').lean();
  if (p.khusus?.length) return User.find({ _id: { $in: p.khusus }, isActive: true }).select('_id').lean();
  const cabang = p.semuaCabang ? await Cabang.find({ owner: p.pengirim }).distinct('_id') : p.cabang;
  return User.find({ cabang: { $in: cabang }, role: { $in: STAF }, isActive: true }).select('_id').lean();
}

// Muncul di jendela HP. Hanya jalan di server yang punya kunci Firebase.
async function kirimKeHP(p, kirim = ambilPengirim()) {
  if (!kirim) return 0;
  const users = await penerima(p);
  const perangkat = await PerangkatNotif.find({ user: { $in: users.map(u => u._id) } }).select('token').lean();
  const pesan = {
    judul: p.judul,
    isi: p.isi.length > 300 ? `${p.isi.slice(0, 297)}...` : p.isi,
    data: { jenis: 'pengumuman', id: String(p._id) },
    kanal: 'pengumuman',
  };
  let terkirim = 0;
  for (let i = 0; i < perangkat.length; i += SEKALI_KIRIM) {
    await Promise.all(perangkat.slice(i, i + SEKALI_KIRIM).map(async hp => {
      const hasil = await kirim(hp.token, pesan);
      if (hasil === 'terkirim') terkirim += 1;
      if (hasil === 'token_mati') await PerangkatNotif.deleteOne({ _id: hp._id });
    }));
  }
  return terkirim;
}

module.exports = { STAF, saringanUntuk, untukUser, kirimKeHP };
