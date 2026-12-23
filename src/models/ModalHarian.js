const mongoose = require('mongoose');

// Catatan total modal satu cabang pada akhir satu hari (WIB).
// Diisi otomatis tiap malam oleh utils/modalHarian.js; tidak pernah diedit manual.
const modalHarianSchema = new mongoose.Schema({
  cabang:       { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', required: true },
  owner:        { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  tanggal:      { type: String, required: true }, // 'YYYY-MM-DD' WIB
  kasTunai:     { type: Number, default: 0 },
  brankas:      { type: Number, default: 0 },
  saldoDigital: { type: Number, default: 0 },
  nilaiStok:    { type: Number, default: 0 },
  total:        { type: Number, default: 0 },
  dicatatPada:  { type: Date, default: Date.now },
}, { timestamps: true });

// Satu catatan per cabang per hari: mencegah dobel walau server jalan di beberapa proses.
modalHarianSchema.index({ cabang: 1, tanggal: 1 }, { unique: true });
modalHarianSchema.index({ owner: 1, tanggal: -1 });

module.exports = mongoose.model('ModalHarian', modalHarianSchema);
