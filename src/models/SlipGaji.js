const mongoose = require('mongoose');

// Satu slip per karyawan per bulan. Selama draf, angkanya dihitung langsung dari
// absensi dan hanya koreksi Owner yang disimpan. Saat dikirim, hasilnya dibekukan di
// `isi` sehingga perubahan absensi atau aturan tidak mengubah slip lama.
const schema = new mongoose.Schema({
  owner:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  user:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  cabang:  { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang' },
  bulan:   { type: String, required: true }, // YYYY-MM
  status:  { type: String, enum: ['draf', 'terkirim'], default: 'draf' },
  urut:    { type: Number },                 // nomor urut slip Owner di bulan itu
  koreksi: { type: mongoose.Schema.Types.Mixed, default: {} },
  isi:     { type: mongoose.Schema.Types.Mixed, default: null },
  dikirimPada: { type: Date },
  riwayat: [{ _id: false, aksi: String, rincian: String, pada: { type: Date, default: Date.now } }],
}, { timestamps: true, minimize: false });

schema.index({ user: 1, bulan: 1 }, { unique: true });
schema.index({ owner: 1, bulan: 1, urut: 1 }, { unique: true, partialFilterExpression: { urut: { $type: 'number' } } });

module.exports = mongoose.model('SlipGaji', schema);
