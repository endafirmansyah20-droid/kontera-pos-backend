const PerangkatNotif = require('../models/PerangkatNotif');

const ambilToken = (req) => {
  const t = req.body?.token;
  return typeof t === 'string' && t.length >= 20 && t.length <= 4096 ? t : null;
};

exports.daftar = async (req, res) => {
  try {
    const token = ambilToken(req);
    if (!token) return res.status(400).json({ success: false, message: 'Token perangkat tidak valid' });
    await PerangkatNotif.updateOne({ token }, { $set: { user: req.user._id } }, { upsert: true });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// Boleh semua peran: kalau HP bekas Owner dipakai masuk karyawan, HP itu harus berhenti
// menerima notifikasi Owner. Yang tahu token hanya HP itu sendiri.
exports.hapus = async (req, res) => {
  try {
    const token = ambilToken(req);
    if (!token) return res.status(400).json({ success: false, message: 'Token perangkat tidak valid' });
    await PerangkatNotif.deleteOne({ token });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};
