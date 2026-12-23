const mongoose = require('mongoose');

// HP yang menerima notifikasi. Satu token = satu HP, dan hanya milik satu akun
// (akun terakhir yang masuk di HP itu).
const schema = new mongoose.Schema({
  user:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  token: { type: String, required: true, unique: true },
}, { timestamps: true });

module.exports = mongoose.model('PerangkatNotif', schema);
