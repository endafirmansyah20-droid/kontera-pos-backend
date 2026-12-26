const mongoose = require('mongoose');

// Kode sekali pakai untuk membawa login Google dari browser HP kembali ke APK.
const schema = new mongoose.Schema({
  kodeHash:  { type: String, required: true, unique: true },
  tantangan: { type: String, required: true }, // sha256 rahasia yang hanya disimpan APK peminta
  user:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  berlaku:   { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

module.exports = mongoose.model('KodeMasuk', schema);
