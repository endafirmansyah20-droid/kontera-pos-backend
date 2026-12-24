const mongoose = require('mongoose');

// Data gaji karyawan. Sengaja terpisah dari User: data User dikirim ke banyak
// halaman (daftar teknisi, daftar user), sedangkan ini hanya boleh dilihat Owner.
const schema = new mongoose.Schema({
  user:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  gajiPokok:  { type: Number, default: 0, min: 0 },
  jabatan:    { type: String, default: '', trim: true, maxlength: 40 },
  bank:       { type: String, default: '', trim: true, maxlength: 30 },
  rekening:   { type: String, default: '', trim: true, maxlength: 30 },
  mulaiKerja: { type: String, default: '' }, // YYYY-MM-DD, tanggal kalender tanpa zona waktu
}, { timestamps: true });

module.exports = mongoose.model('DataGaji', schema);
