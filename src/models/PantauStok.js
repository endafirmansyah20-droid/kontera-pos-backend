const mongoose = require('mongoose');

// Catatan pemeriksaan stok terakhir per cabang: produk mana yang saat itu masih ada stoknya.
// Produk yang tadinya ada lalu jadi 0 = "baru habis". Dipakai utils/notifStok.js.
const schema = new mongoose.Schema({
  cabang:  { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', required: true, unique: true },
  berstok: [{ type: mongoose.Schema.Types.ObjectId }],
}, { timestamps: true });

module.exports = mongoose.model('PantauStok', schema);
