const mongoose = require('mongoose');

// Pengumuman satu arah: Owner → admin/karyawan tokonya, atau developer → semua pengguna.
const schema = new mongoose.Schema({
  dari:        { type: String, enum: ['owner', 'developer'], required: true },
  pengirim:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  judul:       { type: String, required: true, trim: true, maxlength: 100 },
  isi:         { type: String, required: true, trim: true, maxlength: 1000 },
  // Dari Owner: semua cabang miliknya, atau cabang tertentu saja.
  semuaCabang: { type: Boolean, default: true },
  cabang:      [{ type: mongoose.Schema.Types.ObjectId, ref: 'Cabang' }],
  // Pemberitahuan otomatis untuk orang tertentu saja (slip gaji). Tidak tampil di daftar kiriman Owner.
  khusus:      [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  // Dari developer: peran yang menerima.
  peran:       [{ type: String, enum: ['owner', 'admin', 'karyawan'] }],
  // Terisi = ajakan memperbarui aplikasi; HP dengan versi di bawah ini melihat pita "Perbarui".
  versiApk:    { type: String, default: '' },
  dibaca:      [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, pada: { type: Date, default: Date.now } }],
}, { timestamps: true });

schema.index({ dari: 1, createdAt: -1 });

module.exports = mongoose.model('Pengumuman', schema);
