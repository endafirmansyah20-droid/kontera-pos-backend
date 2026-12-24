const mongoose = require('mongoose');

// Daftar tipe HP dan jenis kerusakan yang disiapkan developer untuk semua toko.
// Hanya nama: harga tiap toko tetap di ServicePrice, jadi mengubah atau menghapus
// isi katalog tidak pernah mengubah harga yang sudah diisi toko.
const katalogServisSchema = new mongoose.Schema({
  jenis: { type: String, enum: ['tipe', 'kerusakan'], required: true },
  merek: { type: String, default: '', trim: true, maxlength: 30 },
  nama:  { type: String, required: true, trim: true, maxlength: 60 },
  urut:  { type: Number, default: 0 },
  kunci: { type: String, required: true, unique: true }, // mencegah nama ganda (huruf besar/kecil dianggap sama)
}, { timestamps: true });

katalogServisSchema.statics.buatKunci = (jenis, merek, nama) =>
  [jenis, jenis === 'tipe' ? merek : '', nama].map(s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')).join('|');

module.exports = mongoose.model('KatalogServis', katalogServisSchema);
