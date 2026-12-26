const AktivitasSuperadmin = require('../models/AktivitasSuperadmin');

// Dicatat hanya kalau pelakunya superadmin. Gagal mencatat tidak boleh menggagalkan pekerjaannya.
exports.catatAktivitas = async (user, teks) => {
  if (user?.role !== 'superadmin') return;
  try { await AktivitasSuperadmin.create({ oleh: user._id, namaOleh: user.name, teks: teks.slice(0, 300) }); }
  catch (err) { console.error('[aktivitas] gagal mencatat:', err.message); }
};
