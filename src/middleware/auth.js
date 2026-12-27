const jwt      = require('jsonwebtoken');
const mongoose = require('mongoose');
const User     = require('../models/User');
const Cabang   = require('../models/Cabang');
const { catatVersi } = require('../utils/versi');

exports.protect = async (req, res, next) => {
  let token;
  if (req.headers.authorization?.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }
  if (!token) return res.status(401).json({ success: false, message: 'Tidak ada akses, login terlebih dahulu' });

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(decoded.id).populate('cabang', 'nama kode');
    if (!req.user?.isActive) return res.status(401).json({ success: false, message: 'Akun tidak aktif' });
    if (req.user.sesiSejak && decoded.iat < Math.floor(req.user.sesiSejak / 1000)) {
      return res.status(401).json({ success: false, message: 'Password sudah diganti, silakan masuk lagi' });
    }
    if (Date.now() - (req.user.terakhirAktif || 0) > 3600000) {
      User.updateOne({ _id: req.user._id }, { $set: { terakhirAktif: new Date() } }, { timestamps: false }).catch(() => {});
    }
    catatVersi(req);
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Token tidak valid' });
  }
};

exports.adminOnly = (req, res, next) => {
  if (!['admin', 'superadmin'].includes(req.user?.role)) {
    return res.status(403).json({ success: false, message: 'Akses admin diperlukan' });
  }
  next();
};

// Admin, atau owner yang sudah memilih salah satu cabang miliknya (?cabang=<id>).
// Pasang SETELAH cabangFilterWithOwner: di sana cabang dicek milik owner itu dan
// req.user.cabang diisi. Tanpa pilihan cabang, owner tidak boleh menulis data.
exports.adminAtauOwnerCabang = (req, res, next) => {
  if (req.user?.role !== 'owner') return exports.adminOnly(req, res, next);
  if (!req.query.cabang || !req.user.cabang) {
    return res.status(400).json({ success: false, message: 'Pilih cabang terlebih dahulu' });
  }
  next();
};

// Untuk aksi yang juga boleh dilakukan karyawan: hanya memastikan owner sudah memilih cabang.
exports.ownerWajibCabang = (req, res, next) => {
  if (req.user?.role === 'owner') return exports.adminAtauOwnerCabang(req, res, next);
  next();
};

// Sama, tapi untuk dipasang di seluruh router: membaca tetap bebas, mengubah data wajib pilih cabang.
exports.ownerWajibCabangSaatMenulis = (req, res, next) => (
  req.method === 'GET' ? next() : exports.ownerWajibCabang(req, res, next)
);

// Hanya untuk staff aktif di cabang (admin/karyawan). Dipakai fitur absensi:
// owner/superadmin tidak ikut absen.
exports.staffOnly = (req, res, next) => {
  if (!['admin', 'karyawan'].includes(req.user?.role)) {
    return res.status(403).json({ success: false, message: 'Hanya untuk admin/karyawan' });
  }
  if (!req.user?.cabang) {
    return res.status(403).json({ success: false, message: 'Akun belum terhubung ke cabang' });
  }
  next();
};

exports.superAdminOnly = (req, res, next) => {
  if (req.user?.role !== 'superadmin') {
    return res.status(403).json({ success: false, message: 'Akses super admin diperlukan' });
  }
  next();
};

// Hanya owner (dan superadmin sebagai override) yang boleh akses.
exports.ownerOnly = (req, res, next) => {
  if (!['owner', 'superadmin'].includes(req.user?.role)) {
    return res.status(403).json({ success: false, message: 'Akses owner diperlukan' });
  }
  next();
};

// Khusus owner toko, TANPA override superadmin. Dipakai untuk mengubah target dan
// menyalin produk antar cabang: keputusan pemilik usaha, bukan developer aplikasi.
exports.ownerStrict = (req, res, next) => {
  if (req.user?.role !== 'owner') {
    return res.status(403).json({ success: false, message: 'Hanya Owner yang bisa melakukan ini' });
  }
  next();
};

// Middleware: otomatis filter query berdasarkan cabang user
// SuperAdmin: bisa lihat semua atau filter per cabang
// Admin/Karyawan: STRICT — hanya data cabangnya, data null tidak ikut
exports.cabangFilter = (req, res, next) => {
  if (req.user.role === 'superadmin') {
    // SuperAdmin: optional filter by cabang via query param
    req.cabangFilter = req.query.cabang ? { cabang: req.query.cabang } : {};
  } else if (!req.user.cabang) {
    // User tidak punya cabang → blok akses ke data (tampilkan kosong)
    req.cabangFilter = { cabang: { $exists: true, $eq: 'TIDAK_ADA' } }; // match nothing
  } else {
    const cabangId = req.user.cabang._id || req.user.cabang;
    // STRICT: hanya data dengan cabang == ID ini persis (exclude null & cabang lain)
    req.cabangFilter = { cabang: cabangId };
  }
  next();
};

// Middleware: seperti cabangFilter, tapi Owner boleh switch cabang via ?cabang=<id>
// (dibatasi ke cabang milik owner sendiri). Non-owner fallback ke cabangFilter biasa.
exports.cabangFilterWithOwner = async (req, res, next) => {
  try {
    if (req.user?.role === 'owner' && req.query.cabang) {
      if (!mongoose.isValidObjectId(req.query.cabang)) {
        return res.status(400).json({ success: false, message: 'Cabang tidak valid' });
      }
      const cabang = await Cabang.findOne({ _id: req.query.cabang, owner: req.user._id });
      if (!cabang) {
        return res.status(403).json({ success: false, message: 'Cabang bukan milik kamu' });
      }
      req.cabangFilter = { cabang: cabang._id };
      req.user.cabang  = cabang;
      return next();
    }
    return exports.cabangFilter(req, res, next);
  } catch (err) { return next(err); }
};
