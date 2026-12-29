const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema({
  owner:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  cabang:     { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', required: true },
  status:     { type: String, enum: ['aktif', 'nonaktif', 'gratis'], default: 'gratis' },
  // Diisi sejak harga baru (Des 2026). Kosong = langganan lama. Lihat utils/tarif.js.
  jenis:      { type: String, enum: ['pertama', 'tambahan'] },
  expiredAt:  { type: Date, default: null },
  menungguBayar: { type: Boolean }, // belum bisa dipakai sampai tagihan pemiliknya dibayar
  sebelumMati:   { type: String, enum: ['aktif', 'gratis'] }, // status sebelum owner mematikan cabangnya
  harga:      { type: Number, default: 30000 },
  // Harga promo yang dipegang sejak daftar, lihat utils/promo.js. promo kosong = ikut harga normal.
  kunci:      { type: new mongoose.Schema({ promo: String, pertama: Number, tambahan: Number }, { _id: false }), default: undefined },
}, { timestamps: true });

module.exports = mongoose.model('Subscription', subscriptionSchema);
