const mongoose = require('mongoose');

const { ObjectId, Mixed } = mongoose.Schema.Types;

// Pemindahan barang atau saldo antar cabang milik satu owner. Bukan penjualan.
// Barang: stok asal turun saat dikirim, stok tujuan naik setelah ditekan Terima.
// Saldo: kedua akun langsung berubah.
const schema = new mongoose.Schema({
  owner:    { type: ObjectId, ref: 'User', required: true },
  jenis:    { type: String, enum: ['barang', 'saldo'], required: true },
  dari:     { type: ObjectId, ref: 'Cabang', required: true },
  ke:       { type: ObjectId, ref: 'Cabang', required: true },
  dariNama: String,
  keNama:   String,
  // kurang = yang diterima lebih sedikit; owner lalu memilih `putusan` untuk sisanya.
  status:   { type: String, enum: ['dikirim', 'selesai', 'kurang', 'batal'], required: true },
  putusan:  { type: String, enum: ['kembali', 'hilang', null], default: null },
  items: [{
    produk:   { type: ObjectId, ref: 'Product', required: true }, // di cabang asal
    tujuan:   { type: ObjectId, ref: 'Product' },                 // diisi saat diterima
    kode: String, nama: String, unit: String,
    jumlah:   { type: Number, required: true },
    diterima: { type: Number, default: null },
    // Modal yang ikut pindah, urut dari stok terlama seperti urutan jual di kasir.
    batch: [{ _id: false, jumlah: Number, modal: Number, masuk: Date, expiryDate: Date }],
    salinan: Mixed, // dipakai kalau produknya belum ada di cabang tujuan
  }],
  nilai:    { type: Number, default: 0 }, // total modal barang, atau nominal saldo
  akunDari: { type: ObjectId, ref: 'Saldo' },
  akunKe:   { type: ObjectId, ref: 'Saldo' },
  akunDariNama: String,
  akunKeNama:   String,
  biaya:    { type: Number, default: 0 },
  oleh:         { type: ObjectId, ref: 'User' },
  olehNama:     String,
  diterimaNama: String,
  diterimaPada: Date,
  dibatalkanNama: String,
  dibatalkanPada: Date,
  // Dibuat aplikasi tiap kali formulir dibuka: ketukan ganda tidak mengirim dua kali.
  kunci:    String,
}, { timestamps: true });

schema.index({ owner: 1, createdAt: -1 });
schema.index({ ke: 1, status: 1 });
schema.index({ dari: 1, status: 1 });
schema.index({ owner: 1, kunci: 1 }, { unique: true, partialFilterExpression: { kunci: { $type: 'string' } } });

module.exports = mongoose.model('TransferCabang', schema);
