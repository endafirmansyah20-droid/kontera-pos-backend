const mongoose = require('mongoose');

// Pengaturan KonterA sebagai layanan (bukan pengaturan toko). Hanya satu dokumen.
const schema = new mongoose.Schema({
  _id:                  { type: String, default: 'platform' },
  hargaPerBulan:        { type: Number, default: 30000 }, // langganan lama saja, lihat utils/tarif.js
  hargaPertama:         { type: Number, default: 35000 },
  hargaTambahan:        { type: Number, default: 10000 },
  durasi:               { type: [Number], default: [1, 2, 3, 6] },
  kapasitasDikabariPada:{ type: Date, default: null },
}, { timestamps: true });

const BAWAAN = { hargaPerBulan: 30000, hargaPertama: 35000, hargaTambahan: 10000, durasi: [1, 2, 3, 6], kapasitasDikabariPada: null };
schema.statics.ambil = async function () {
  return { ...BAWAAN, ...(await this.findById('platform').lean()) };
};

module.exports = mongoose.model('PengaturanPlatform', schema);
