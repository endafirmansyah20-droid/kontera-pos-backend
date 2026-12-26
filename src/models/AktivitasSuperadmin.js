const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  oleh:     { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  namaOleh: { type: String, default: '' },
  teks:     { type: String, required: true, maxlength: 300 },
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ createdAt: -1 });

module.exports = mongoose.model('AktivitasSuperadmin', schema);
