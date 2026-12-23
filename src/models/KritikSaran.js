const mongoose = require('mongoose');

// Pesan Owner untuk pengembang KonterA. Dibaca dan dibalas dari akun Super Admin.
const schema = new mongoose.Schema({
  owner:         { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  jenis:         { type: String, enum: ['saran', 'kritik', 'masalah'], required: true },
  isi:           { type: String, required: true, trim: true, maxlength: 2000 },
  status:        { type: String, enum: ['baru', 'diproses', 'selesai'], default: 'baru' },
  balasan:       { type: String, trim: true, maxlength: 2000, default: '' },
  dibalasPada:   { type: Date, default: null },
  balasanDibaca: { type: Boolean, default: true }, // false = ada balasan yang belum dilihat Owner
}, { timestamps: true });

module.exports = mongoose.model('KritikSaran', schema);
