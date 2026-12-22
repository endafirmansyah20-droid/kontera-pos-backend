const mongoose = require('mongoose');

// Riwayat mutasi saldo: satu dokumen per mutasi. Dulu disimpan sebagai array di
// dokumen Saldo, yang dibatasi MongoDB 16 MB per dokumen.
// Jangan menulis langsung ke sini; pakai utils/saldo.js supaya saldo ikut berubah.
const mutasiSaldoSchema = new mongoose.Schema({
  saldo:  { type: mongoose.Schema.Types.ObjectId, ref: 'Saldo', required: true },
  cabang: { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang' },
  urut:   { type: Number, required: true }, // nomor urut per akun, mulai dari 1
  type:   { type: String, enum: ['masuk', 'keluar'], required: true },
  amount: { type: Number },
  keterangan:   { type: String },
  refTransaksi: { type: String },
  invoice:      { type: String }, // nomor invoice yang disebut di keterangan, untuk pencarian
  saldoBefore:  { type: Number },
  saldoAfter:   { type: Number },
  createdBy:    { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

mutasiSaldoSchema.index({ saldo: 1, urut: 1 }, { unique: true });
mutasiSaldoSchema.index({ invoice: 1 }, { partialFilterExpression: { invoice: { $type: 'string' } } });

module.exports = mongoose.model('MutasiSaldo', mutasiSaldoSchema);
