const mongoose = require('mongoose');
const { PROMO_AWAL, hargaPada } = require('../utils/promo');

// Pengaturan KonterA sebagai layanan (bukan pengaturan toko). Hanya satu dokumen.
const schema = new mongoose.Schema({
  _id:                  { type: String, default: 'platform' },
  hargaPerBulan:        { type: Number, default: 30000 }, // langganan lama saja, lihat utils/tarif.js
  normalPertama:        { type: Number, default: 70000 }, // harga sebelum promo
  normalTambahan:       { type: Number, default: 20000 },
  promo:                { type: [new mongoose.Schema({ nama: String, persen: Number, mulai: String, sampai: String }, { _id: false })], default: () => [PROMO_AWAL] },
  durasi:               { type: [Number], default: [1, 2, 3, 6] },
  kapasitasDikabariPada:{ type: Date, default: null },
}, { timestamps: true });

const BAWAAN = { hargaPerBulan: 30000, normalPertama: 70000, normalTambahan: 20000, promo: [PROMO_AWAL], durasi: [1, 2, 3, 6], kapasitasDikabariPada: null };
// hargaPertama, hargaTambahan, dan promoAktif dihitung untuk waktu `kini`, bukan disimpan.
schema.statics.ambil = async function (kini = new Date()) {
  const isi = { ...BAWAAN, ...(await this.findById('platform').lean()) };
  return { ...isi, ...hargaPada(isi, kini) };
};

module.exports = mongoose.model('PengaturanPlatform', schema);
