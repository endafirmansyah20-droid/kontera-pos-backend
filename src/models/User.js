const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name:     { type: String, required: true, trim: true },
  username: { type: String, required: true, unique: true, trim: true },
  email:    {
    type: String,
    required: false,
    unique: true,
    sparse: true,
    lowercase: true,
    trim: true,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Format email tidak valid'],
  },
  password: { type: String, required: true, minlength: 6 },
  role:     { type: String, enum: ['superadmin', 'owner', 'admin', 'karyawan'], default: 'karyawan' },
  cabang:   { type: mongoose.Schema.Types.ObjectId, ref: 'Cabang', default: null },
  // Setiap ganti jabatan dicatat, supaya gaji bulan itu tetap memakai jabatan lamanya (lihat rolePada).
  riwayatRole: { type: [{ _id: false, dari: String, ke: String, pada: Date }], select: false },
  avatar:   { type: String, default: '' },
  isActive: { type: Boolean, default: true },
  lastLogin:{ type: Date },
  sesiSejak:{ type: Date }, // login sebelum waktu ini ditolak (diisi saat reset password lewat email)
  terakhirAktif: { type: Date }, // terakhir memakai aplikasi, dicatat paling sering sejam sekali
  // Versi aplikasi yang terakhir dipakai, per jenis. nomor kosong = versi lama yang belum mengirim nomornya.
  versi: {
    apk: { nomor: String, pada: Date },
    web: { nomor: String, pada: Date },
  }
}, { timestamps: true });

userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.post('init', function() { this.$locals.roleAwal = this.role; });
userSchema.pre('save', async function() {
  const dari = this.$locals.roleAwal;
  if (this.isNew || !dari || !this.isModified('role') || dari === this.role) return;
  await this.constructor.updateOne({ _id: this._id }, { $push: { riwayatRole: { dari, ke: this.role, pada: new Date() } } }, { timestamps: false });
  this.$locals.roleAwal = this.role;
});

userSchema.methods.comparePassword = function(password) {
  return bcrypt.compare(password, this.password);
};

userSchema.methods.toJSON = function() {
  const obj = this.toObject();
  delete obj.password;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
