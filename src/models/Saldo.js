const mongoose = require('mongoose');

const ALLOWED_MENU_VALUES = [
  'pulsa', 'kuota', 'topup_ewallet', 'topup_game',
  'token_listrik', 'transfer', 'tarik_tunai', 'tagihan'
];

const saldoSchema = new mongoose.Schema({
  akunId:   { type: String, required: true },  // unique per cabang, bukan global
  namaAkun: { type: String, required: true },
  group:    { type: String, enum: ['Server Pulsa', 'Bank', 'E-Wallet', 'Tunai'], required: true },
  icon:     { type: String, default: '💳' },
  iconFile: { type: String, default: '' },
  saldo:    { type: Number, default: 0 },
  isActive: { type: Boolean, default: true },
  cabang:   { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', index: true },
  // Menu transaksi digital yang diizinkan. [] = tampil semua menu.
  allowedMenus: { type: [String], enum: ALLOWED_MENU_VALUES, default: [] },
  // Urutan tampil menu transaksi digital. [] = urutan default.
  menuOrder:    { type: [String], enum: ALLOWED_MENU_VALUES, default: [] },
  // Banyaknya mutasi akun ini di koleksi MutasiSaldo (= nomor urut terakhir).
  jumlahMutasi: { type: Number },
  // Riwayat lama sebelum dipindah ke MutasiSaldo. Hanya cadangan: jangan ditulis atau dibaca.
  mutasi:   { type: Array, select: false, default: undefined },
}, { timestamps: true });

module.exports = mongoose.model('Saldo', saldoSchema);