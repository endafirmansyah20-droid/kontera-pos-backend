const mongoose = require('mongoose');

const kasSnapshotSchema = new mongoose.Schema({
  cabang: { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', default: null },
  bulan: { type: Number, required: true }, // 0-11 (JS month)
  tahun: { type: Number, required: true },
  totalCashMinus: { type: Number, default: 0 },
  totalCashPlus: { type: Number, default: 0 },
  snapshottedAt: { type: Date, default: Date.now },
}, { timestamps: true });

kasSnapshotSchema.index({ cabang: 1, bulan: 1, tahun: 1 }, { unique: true });

module.exports = mongoose.model('KasSnapshot', kasSnapshotSchema);
