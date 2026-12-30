const mongoose = require('mongoose');

// Satu baris tiap halaman bayar QRIS yang dibuat untuk tagihan langganan seorang owner.
// periksa = uang masuk, tapi tagihannya sudah berubah: superadmin yang memutuskan.
const schema = new mongoose.Schema({
  owner:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  namaOwner:    { type: String, default: '' },
  orderId:      { type: String, required: true, unique: true },
  trxId:        { type: String, default: '' },     // nomor transaksi di iPaymu, diisi saat lunas
  status:       { type: String, enum: ['membuat', 'menunggu', 'lunas', 'periksa', 'ditangani', 'kedaluwarsa', 'gagal'], default: 'membuat' },
  terbuka:      { type: Boolean, default: true },  // hanya boleh satu per owner
  tuntas:       { type: Boolean, default: false }, // iPaymu sudah memberi jawaban akhir, tidak perlu ditanya lagi
  // Tagihan yang dilihat owner saat halaman bayar dibuat.
  kode:         { type: String, required: true },
  dihitungPada: { type: Date, required: true },
  bulan:        { type: Number, required: true },
  jumlah:       { type: Number, required: true, min: 1 },
  rincian:      { type: [{ _id: false, nama: String, jumlah: Number }], default: [] },
  halaman:      { type: String, default: '' }, // alamat halaman bayar iPaymu
  kedaluwarsa:  { type: Date },
  dicekPada:    { type: Date },
  dibayarPada:  { type: Date },
  berlakuSampai:{ type: Date },
  alasan:       { type: String, default: '' },
}, { timestamps: true });
schema.index({ owner: 1 }, { unique: true, partialFilterExpression: { terbuka: true } });
schema.index({ tuntas: 1, createdAt: -1 });

module.exports = mongoose.model('PembayaranQris', schema);
