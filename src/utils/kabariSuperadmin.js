const kabariAkun = require('./kabariAkun');

// Notifikasi ke HP semua superadmin.
module.exports = async function kabariSuperadmin(judul, isi, jenis) {
  try {
    const User = require('../models/User');
    await kabariAkun(await User.find({ role: 'superadmin', isActive: true }).distinct('_id'), judul, isi, jenis);
  } catch (err) { console.error(`[${jenis}] kabar ke superadmin gagal:`, err.message); }
};
