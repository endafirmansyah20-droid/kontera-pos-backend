const mongoose = require('mongoose');

// Satu baris tiap kali pembayaran dikonfirmasi superadmin atau masuk lewat QRIS. Nama toko disalin supaya
// riwayat tetap terbaca walaupun toko atau akunnya berubah.
const schema = new mongoose.Schema({
  subscription:  { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', required: true, index: true },
  cabang:        { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang' },
  owner:         { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  namaCabang:    { type: String, default: '' },
  namaOwner:     { type: String, default: '' },
  // Satu pembayaran untuk semua cabang pemilik. Kosong = pembayaran lama, satu cabang saja.
  rincian:       { type: [{ _id: false, cabang: mongoose.Schema.Types.ObjectId, nama: String, harga: Number, bulanKurang: Number }], default: undefined },
  bulan:         { type: Number, required: true, min: 0, max: 24 },
  jumlah:        { type: Number, required: true, min: 0 },
  berlakuSampai: { type: Date, required: true },
  oleh:          { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // kosong = QRIS otomatis
  cara:          { type: String, enum: ['qris'] },                       // kosong = transfer
  orderId:       { type: String },
}, { timestamps: true });
schema.index({ createdAt: -1 });

module.exports = mongoose.model('PembayaranLangganan', schema);
