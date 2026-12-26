// Notifikasi ke HP semua superadmin. Diam saja kalau kunci Firebase tidak ada (mis. di komputer lokal).
module.exports = async function kabariSuperadmin(judul, isi, jenis) {
  try {
    const kirim = require('./kirimNotif').ambilPengirim();
    if (!kirim) return;
    const User = require('../models/User');
    const PerangkatNotif = require('../models/PerangkatNotif');
    const akun = await User.find({ role: 'superadmin', isActive: true }).distinct('_id');
    const hp = await PerangkatNotif.find({ user: { $in: akun } }).select('token').lean();
    await Promise.all(hp.map(p => kirim(p.token, { judul, isi, data: { jenis }, kanal: 'pengumuman' })));
  } catch (err) { console.error(`[${jenis}] kabar ke superadmin gagal:`, err.message); }
};
