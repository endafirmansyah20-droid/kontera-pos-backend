const mongoose = require('mongoose');

// Notifikasi stok yang sudah muncul di jendela HP Owner. Lonceng menghitung stok menipis dari
// keadaan sekarang, jadi tanpa catatan ini barang yang keburu diisi lagi hilang dari lonceng.
const schema = new mongoose.Schema({
  owner:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  cabang:  { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', required: true },
  keadaan: { type: String, enum: ['habis', 'menipis'], required: true },
  produk:  [{ _id: { type: mongoose.Schema.Types.ObjectId }, nama: String, sisa: Number }],
}, { timestamps: true });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

module.exports = mongoose.model('RiwayatNotifStok', schema);
