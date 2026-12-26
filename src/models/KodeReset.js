const mongoose = require('mongoose');

// Permintaan reset password lewat email. Dicatat per alamat email, juga yang tidak terdaftar,
// supaya jawaban server sama dan orang luar tidak bisa menebak email siapa yang punya akun.
const schema = new mongoose.Schema({
  email:        { type: String, required: true, unique: true },
  emailBaru:    String,                        // hanya untuk ganti email; `email` di atas berisi ganti:<id user>
  user:         { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  kodeHash:     String,
  berlaku:      Date,                          // batas waktu kode
  salah:        { type: Number, default: 0 },
  tiketHash:    String,                        // diberikan setelah kode cocok
  tiketBerlaku: Date,
  terakhir:     Date,                          // kiriman terakhir
  mulai:        Date,                          // awal jendela hitungan kiriman
  jumlah:       { type: Number, default: 0 },
  hapusPada:    { type: Date, index: { expireAfterSeconds: 0 } },
});

module.exports = mongoose.model('KodeReset', schema);
