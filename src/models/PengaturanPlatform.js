const mongoose = require('mongoose');

// Pengaturan KonterA sebagai layanan (bukan pengaturan toko). Hanya satu dokumen.
const schema = new mongoose.Schema({
  _id:                  { type: String, default: 'platform' },
  hargaPerBulan:        { type: Number, default: 30000 },
  durasi:               { type: [Number], default: [1, 2, 3, 6] },
  kapasitasDikabariPada:{ type: Date, default: null },
}, { timestamps: true });

schema.statics.ambil = async function () {
  return (await this.findById('platform').lean()) || { hargaPerBulan: 30000, durasi: [1, 2, 3, 6], kapasitasDikabariPada: null };
};

module.exports = mongoose.model('PengaturanPlatform', schema);
