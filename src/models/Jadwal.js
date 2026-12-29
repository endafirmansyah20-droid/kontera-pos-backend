const mongoose = require('mongoose');

const Id = mongoose.Schema.Types.ObjectId;
const JAM = /^([01]\d|2[0-3]):[0-5]\d$/;

// Pilihan shift satu cabang, diatur Owner.
const ShiftCabang = mongoose.model('ShiftCabang', new mongoose.Schema({
  cabang: { type: Id, ref: 'Cabang', required: true, unique: true },
  shift: [{
    nama:    { type: String, required: true, trim: true, maxlength: 20 },
    mulai:   { type: String, required: true, match: JAM }, // jam WIB
    selesai: { type: String, required: true, match: JAM }, // lebih awal dari mulai = lewat tengah malam
  }],
  // Shift yang sudah dihapus tetap disimpan supaya nilai absensi sebelum tanggal `sampai` tidak berubah.
  dihapus: [{ nama: String, mulai: String, selesai: String, sampai: String }],
}, { timestamps: true }));

// Jadwal satu minggu di satu cabang. Minggu yang tidak punya catatan mengikuti catatan terakhir sebelumnya.
const jadwalMinggu = new mongoose.Schema({
  cabang: { type: Id, ref: 'Cabang', required: true },
  minggu: { type: String, required: true }, // tanggal Senin, 'YYYY-MM-DD'
  // { <idUser>: { 0: <idShift> | 'libur', ... 6 } }, 0 = Senin. Yang tidak ada = belum diatur.
  isi:    { type: mongoose.Schema.Types.Mixed, default: {} },
  diubahOleh: { type: Id, ref: 'User' },
}, { timestamps: true, minimize: false });
jadwalMinggu.index({ cabang: 1, minggu: -1 }, { unique: true });
const JadwalMinggu = mongoose.model('JadwalMinggu', jadwalMinggu);

// Tanda bahwa pengingat lupa absen sudah dikirim. _id '<idUser>:<tanggal>' membuatnya paling banyak sekali sehari.
const IngatAbsen = mongoose.model('IngatAbsen', new mongoose.Schema({
  _id: String,
  createdAt: { type: Date, default: Date.now, expires: 7 * 86400 },
}));

module.exports = { ShiftCabang, JadwalMinggu, IngatAbsen, JAM };
