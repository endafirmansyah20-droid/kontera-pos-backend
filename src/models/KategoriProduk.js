const mongoose = require('mongoose');

// Kategori produk fisik buatan owner, berlaku di semua cabangnya.
// Product.category menyimpan `nama` langsung, jadi aplikasi versi lama tetap bisa menampilkannya.
const kategoriProdukSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  nama:  { type: String, required: true, trim: true, maxlength: 30 },
  kunci: { type: String, required: true }, // nama huruf kecil, pencegah nama kembar
}, { timestamps: true });
kategoriProdukSchema.index({ owner: 1, kunci: 1 }, { unique: true });

module.exports = mongoose.model('KategoriProduk', kategoriProdukSchema);
