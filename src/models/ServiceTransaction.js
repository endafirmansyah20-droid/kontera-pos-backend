const mongoose = require('mongoose');

const serviceTransactionSchema = new mongoose.Schema({
  // ── Nomor invoice ──────────────────────────────────────────
  invoiceNumber: { type: String, unique: true },

  // ── Data pelanggan ─────────────────────────────────────────
  customerName:  { type: String, required: true, trim: true },
  customerPhone: { type: String, trim: true, default: '' },
  customerId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },

  // ── Data HP ────────────────────────────────────────────────
  deviceBrand:   { type: String, trim: true, default: '' }, // Merk: Samsung, iPhone, dll
  deviceModel:   { type: String, trim: true, default: '' }, // Tipe: Galaxy A54, iPhone 13
  deviceColor:   { type: String, trim: true, default: '' },
  imei:          { type: String, trim: true, default: '' },

  // ── Kerusakan & pekerjaan ──────────────────────────────────
  complaint:     { type: String, required: true, trim: true }, // Keluhan pelanggan
  diagnosis:     { type: String, trim: true, default: '' },    // Diagnosa teknisi
  workDone:      { type: String, trim: true, default: '' },    // Pekerjaan yang dilakukan

  // ── Item sparepart (dari stok atau beli eksternal) ─────────
  sparepartItems: [{
    sparepartId: { type: mongoose.Schema.Types.ObjectId, ref: 'SparePartStock', default: null },
    name:        { type: String, required: true },
    qty:         { type: Number, required: true, min: 1 },
    hargaBeli:   { type: Number, required: true, min: 0 },
    hargaJual:   { type: Number, required: true, min: 0 },
    source:      { type: String, enum: ['stok', 'eksternal'], required: true },
  }],

  // ── Biaya ──────────────────────────────────────────────────
  partsCost:     { type: Number, default: 0 },  // Biaya sparepart / bahan
  serviceFee:    { type: Number, default: 0 },  // Biaya jasa
  totalCost:     { type: Number, default: 0 },  // partsCost + serviceFee

  // ── Profit (biaya jasa adalah laba, parts adalah modal) ────
  profit:        { type: Number, default: 0 },  // serviceFee - overhead (= serviceFee saja by default)

  // ── Status servis ──────────────────────────────────────────
  status: {
    type: String,
    enum: ['antrian', 'proses', 'selesai', 'diambil', 'batal'],
    default: 'antrian'
  },

  // ── Pembayaran ─────────────────────────────────────────────
  isPaid:        { type: Boolean, default: false },
  paidAt:        { type: Date },
  paymentMethod: { type: String, default: 'cash' },
  // Hanya diisi server, saat uang servis digabung ke retail (utils/servisRetail.js)
  digabung:      { type: Boolean, default: false },
  akunBayar:     { akunId: { type: String }, namaAkun: { type: String } }, // akun tujuan QRIS/transfer

  // ── Tanggal masuk & estimasi selesai ──────────────────────
  receivedAt:    { type: Date, default: Date.now },
  estimatedDone: { type: Date },
  completedAt:   { type: Date, default: null },  // Diisi saat status jadi diambil/batal

  // ── Keuangan servis terpisah ───────────────────────────────
  // Pengeluaran khusus servis dicatat di ServiceFinance

  // ── Metadata ───────────────────────────────────────────────
  createdBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  technician: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: false, default: null },
  notes:      { type: String, default: '' },
  poinMember: { type: Number, default: null }, // poin yang diberikan saat diambil; null = data lama
  isVoid:     { type: Boolean, default: false },
  isArchived: { type: Boolean, default: false },
  cabang: { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', index: true },
}, { timestamps: true });

// Auto-generate invoice number
serviceTransactionSchema.pre('save', async function (next) {
  if (this.invoiceNumber) return next();
  const today = new Date();
  const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '');
  // Lanjut dari nomor terakhir, bukan dari jumlah: kalau ada yang terhapus, jumlah menunjuk nomor yang sudah dipakai.
  const last = await this.constructor.findOne(
    { invoiceNumber: new RegExp(`^SRV-${dateStr}-`) }, { invoiceNumber: 1 }, { sort: { invoiceNumber: -1 } }
  ).lean();
  const nomor = (parseInt(last?.invoiceNumber.split('-').pop(), 10) || 0) + 1;
  this.invoiceNumber = `SRV-${dateStr}-${String(nomor).padStart(4, '0')}`;
  next();
});

// Auto-hitung partsCost dari sparepartItems (kalau ada), lalu totalCost & profit
serviceTransactionSchema.pre('save', function (next) {
  if (Array.isArray(this.sparepartItems) && this.sparepartItems.length > 0) {
    this.partsCost = this.sparepartItems.reduce(
      (sum, item) => sum + ((item.hargaBeli || 0) * (item.qty || 0)), 0
    );
  }
  this.totalCost = this.serviceFee || 0;           // Total bayar pelanggan = Biaya Service HP
  this.profit    = (this.serviceFee || 0) - (this.partsCost || 0); // Laba = Service - Sparepart
  next();
});

module.exports = mongoose.model('ServiceTransaction', serviceTransactionSchema);
