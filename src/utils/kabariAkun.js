// Notifikasi ke semua HP milik akun tertentu. Diam saja kalau kunci Firebase tidak ada (mis. di komputer lokal).
module.exports = async function kabariAkun(akun, judul, isi, jenis) {
  try {
    const kirim = require('./kirimNotif').ambilPengirim();
    if (!kirim) return;
    const PerangkatNotif = require('../models/PerangkatNotif');
    const hp = await PerangkatNotif.find({ user: { $in: akun } }).select('token').lean();
    await Promise.all(hp.map(p => kirim(p.token, { judul, isi, data: { jenis }, kanal: 'pengumuman' })));
  } catch (err) { console.error(`[${jenis}] kabar ke HP gagal:`, err.message); }
};
