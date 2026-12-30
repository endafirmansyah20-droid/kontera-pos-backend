const mongoose = require('mongoose');

// Bukti transfer bank yang dikirim owner untuk tagihan langganannya. Langganan baru diperpanjang
// setelah superadmin mencocokkannya dengan mutasi rekening lalu menerimanya.
const schema = new mongoose.Schema({
  owner:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  namaOwner:    { type: String, default: '' },
  namaToko:     { type: String, default: '' },
  status:       { type: String, enum: ['menunggu', 'diterima', 'ditolak'], default: 'menunggu' },
  bank:         { type: String, required: true },
  pengirim:     { type: String, required: true, trim: true, maxlength: 60 },
  foto:         { type: String, required: true }, // nama berkas di folder bukti (utils/buktiTransfer.js)
  // Tagihan yang dilihat owner saat mengirim bukti.
  kode:         { type: String, required: true },
  dihitungPada: { type: Date, required: true },
  bulan:        { type: Number, required: true },
  jumlah:       { type: Number, required: true, min: 1 },
  jumlahCabang: { type: Number, default: 1 },
  alasan:       { type: String, default: '' },
  diputusPada:  { type: Date },
  berlakuSampai:{ type: Date },
}, { timestamps: true });
schema.index({ owner: 1 }, { unique: true, partialFilterExpression: { status: 'menunggu' } }); // hanya satu yang menunggu per owner
schema.index({ owner: 1, createdAt: -1 });
schema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('BuktiTransfer', schema);
