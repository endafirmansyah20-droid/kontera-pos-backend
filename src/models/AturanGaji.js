const mongoose = require('mongoose');

// Aturan gaji per Owner. Aturan yang tidak aktif tidak dihitung dan tidak muncul di slip.
const bernilai = { _id: false, aktif: { type: Boolean, default: false }, nilai: { type: Number, default: 0, min: 0 } };
const schema = new mongoose.Schema({
  owner:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  hariKerja:    { type: Number, default: 26, min: 1, max: 31 }, // pembagi gaji pokok untuk potongan per hari
  liburSebulan: { type: Number, default: 4, min: 0, max: 30 },
  uangHarian:   bernilai,
  premiHadir:   bernilai, // hangus bila tidak masuk 1 hari
  lembur:       bernilai, // per jam
  tunjangan: {
    aktif:   { type: Boolean, default: false },
    tingkat: [{ _id: false, tahun: { type: Number, min: 1, max: 50 }, nilai: { type: Number, min: 0 } }],
  },
  minus: { aktif: { type: Boolean, default: false }, termasukAdmin: { type: Boolean, default: true } },
  cuti:  { aktif: { type: Boolean, default: false }, jatah: { type: Number, default: 12, min: 0, max: 365 } },
  // Pendapatan dan potongan tetap yang dinamai sendiri oleh Owner. _id dipakai koreksi slip, jadi jangan berganti.
  buatan: [{
    jenis: { type: String, enum: ['pendapatan', 'potongan'], required: true },
    nama:  { type: String, required: true, trim: true, maxlength: 40 },
    nilai: { type: Number, required: true, min: 1 },
    semua: { type: Boolean, default: true },
    orang: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], // dipakai kalau semua = false
  }],
}, { timestamps: true });

module.exports = mongoose.model('AturanGaji', schema);
