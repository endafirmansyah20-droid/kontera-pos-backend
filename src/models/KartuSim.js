const mongoose = require('mongoose');

// Kartu SIM milik konter. Karena konter memakai WiFi, masa aktif kartunya sering terlewat.
const schema = new mongoose.Schema({
  cabang:    { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', required: true, index: true },
  operator:  { type: String, required: true, trim: true, maxlength: 30 },
  nomor:     { type: String, required: true, trim: true, maxlength: 20 },
  kegunaan:  { type: String, trim: true, maxlength: 60, default: '' },
  habis:     { type: String, required: true },   // 'YYYY-MM-DD', hari terakhir kartu masih aktif (WIB)
  // Tahap pengingat yang sudah dikabarkan ke HP Owner, lihat utils/kartuSim.js.
  dikabari:  { type: String, default: '' },
  perpanjangan: [{ _id: false, oleh: String, pada: Date, dari: String, sampai: String }],
}, { timestamps: true });

module.exports = mongoose.model('KartuSim', schema);
