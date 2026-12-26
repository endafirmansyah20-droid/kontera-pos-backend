const mongoose = require('mongoose');

// Saklar fitur dan izin per Owner. Yang belum pernah diatur memakai bawaan di utils/fitur.js.
const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  // { servis: { nyala: true, kecuali: ['<idCabang>'] } } : cabang di `kecuali` bernilai sebaliknya.
  fitur: { type: mongoose.Schema.Types.Mixed, default: {} },
  // { admin: { laba: false }, karyawan: { batal: false } }
  izin:  { type: mongoose.Schema.Types.Mixed, default: {} },
  // Kapan absen dimatikan, dipakai slip gaji: bulan yang tersentuh tidak dihitung dari absensi.
  riwayatAbsen: [{ _id: false, cabang: mongoose.Schema.Types.ObjectId, mati: Date, nyala: { type: Date, default: null } }],
}, { timestamps: true, minimize: false });

module.exports = mongoose.model('PengaturanFitur', schema);
