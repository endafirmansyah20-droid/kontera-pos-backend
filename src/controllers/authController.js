const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const Cabang = require('../models/Cabang');
const { catatAktivitas } = require('../utils/aktivitas');
const { untukUser } = require('../utils/fitur');

const signToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE });

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// Data cabang untuk user yang login. Harus sama di login, googleLogin, dan getMe,
// supaya target langsung tampil tanpa perlu buka ulang aplikasi.
const CABANG_FIELDS = 'nama kode alamat targetOmset targetTransaksi';

const STAFF_ROLES = ['admin', 'karyawan'];
const ALL_ROLES   = ['superadmin', 'owner', ...STAFF_ROLES];

// Data user + menu dan izin yang berlaku untuknya.
const denganFitur = async (user) => ({ ...user.toJSON(), ...await untukUser(user) });

const idOf = (ref) => (ref ? String(ref._id || ref) : null);

// Superadmin boleh mengelola semua user. Admin hanya staff (admin/karyawan)
// di cabangnya sendiri. User/admin tanpa cabang tidak pernah dianggap "sama cabang".
const canManageUser = (actor, target) => {
  if (actor.role === 'superadmin') return true;
  const actorCabang = idOf(actor.cabang);
  return !!actorCabang && actorCabang === idOf(target.cabang) && STAFF_ROLES.includes(target.role);
};

// Tambah user dari menu Pengaturan. Wajib login (lihat routes/auth.js):
// superadmin bebas, owner hanya staff di cabang miliknya.
// Pendaftaran owner baru memakai /api/owner/register, bukan endpoint ini.
exports.register = async (req, res) => {
  try {
    const { name, username, password, cabang } = req.body;
    const role = req.body.role || 'karyawan';
    if (!name || !username || !password)
      return res.status(400).json({ success: false, message: 'Semua field wajib diisi' });
    if (String(password).length < 6)
      return res.status(400).json({ success: false, message: 'Password minimal 6 karakter' });

    const allowedRoles = req.user.role === 'superadmin' ? ALL_ROLES : STAFF_ROLES;
    if (!allowedRoles.includes(role))
      return res.status(403).json({ success: false, message: 'Role tidak diizinkan' });

    if (req.user.role !== 'superadmin') {
      const milikOwner = mongoose.isValidObjectId(cabang)
        && await Cabang.findOne({ _id: String(cabang), owner: req.user._id });
      if (!milikOwner) return res.status(403).json({ success: false, message: 'Cabang bukan milik kamu' });
    }

    const existing = await User.findOne({ username: String(username) });
    if (existing) return res.status(400).json({ success: false, message: 'Username sudah digunakan' });

    const user = await User.create({ name, username, password, role, cabang: cabang || null });
    await catatAktivitas(req.user, `Pengguna ${name} ditambahkan`);
    res.status(201).json({ success: true, user });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.login = async (req, res) => {
  try {
    const { username, password } = req.body;
    // Harus teks: objek seperti { "$ne": null } akan dibaca database sebagai perintah pencarian
    if (!username || !password || typeof username !== 'string' || typeof password !== 'string')
      return res.status(400).json({ success: false, message: 'Username dan password wajib diisi' });

    const query = String(username).includes('@')
      ? { email: String(username).toLowerCase().trim() }
      : { username };

    const user = await User.findOne(query).select('+password').populate('cabang', CABANG_FIELDS);
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ success: false, message: 'Username atau password salah' });
    }
    if (!user.isActive) return res.status(401).json({ success: false, message: 'Akun tidak aktif' });

    user.lastLogin = new Date();
    await user.save({ validateBeforeSave: false });

    const token = signToken(user._id);
    res.json({ success: true, token, user: await denganFitur(user) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.googleLogin = async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ success: false, message: 'Credential Google wajib diisi' });
    }

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch (err) {
      return res.status(401).json({ success: false, message: 'Token Google tidak valid' });
    }

    if (!payload?.email) {
      return res.status(401).json({ success: false, message: 'Token Google tidak valid' });
    }

    const user = await User.findOne({ email: payload.email.toLowerCase() })
      .populate('cabang', CABANG_FIELDS);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Akun dengan email ini belum terdaftar. Silakan daftar dulu.',
      });
    }

    if (user.role !== 'owner') {
      return res.status(401).json({ success: false, message: 'Login Google hanya untuk Owner' });
    }

    if (!user.isActive) {
      return res.status(401).json({ success: false, message: 'Akun tidak aktif' });
    }

    user.lastLogin = new Date();
    await user.save({ validateBeforeSave: false });

    const token = signToken(user._id);
    res.json({ success: true, token, user: await denganFitur(user) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('cabang', CABANG_FIELDS);
    if (!user) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    res.json({ success: true, user: await denganFitur(user) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getUsers = async (req, res) => {
  try {
    let query = {};
    // SuperAdmin lihat semua, admin/karyawan hanya lihat user di cabangnya
    if (req.user.role !== 'superadmin') {
      const cabangId = idOf(req.user.cabang);
      if (!cabangId) return res.json({ success: true, data: [] });
      query = { cabang: cabangId };
    }
    const users = await User.find(query).populate('cabang', 'nama kode').sort('-createdAt');
    res.json({ success: true, data: users });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateUser = async (req, res) => {
  try {
    const { name, role, isActive, password, cabang } = req.body;
    const user = await User.findById(req.params.id).select('+password');
    if (!user) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    if (!canManageUser(req.user, user))
      return res.status(403).json({ success: false, message: 'Tidak bisa mengubah user ini' });

    const isSuper = req.user.role === 'superadmin';
    if (role && !(isSuper ? ALL_ROLES : STAFF_ROLES).includes(role))
      return res.status(403).json({ success: false, message: 'Role tidak diizinkan' });
    if (!isSuper && cabang !== undefined && idOf(cabang) !== idOf(user.cabang))
      return res.status(403).json({ success: false, message: 'Tidak bisa memindahkan user ke cabang lain' });
    if (password && String(password).length < 6)
      return res.status(400).json({ success: false, message: 'Password minimal 6 karakter' });

    if (name)                user.name     = name;
    if (role)                user.role     = role;
    if (isActive !== undefined) user.isActive = isActive;
    if (password)            user.password = password;
    // cabang bisa null (untuk superadmin) atau ObjectId
    if (cabang !== undefined) user.cabang  = cabang || null;

    await user.save({ validateBeforeSave: false });
    await catatAktivitas(req.user, isActive !== undefined && !name ? `Akun ${user.name} ${isActive ? 'diaktifkan' : 'dinonaktifkan'}` : `Data pengguna ${user.name} diubah${password ? ', termasuk password' : ''}`);
    const updated = await User.findById(user._id).populate('cabang', 'nama kode');
    res.json({ success: true, user: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    if (!canManageUser(req.user, user))
      return res.status(403).json({ success: false, message: 'Tidak bisa menghapus user ini' });
    await User.findByIdAndDelete(user._id);
    await catatAktivitas(req.user, `Pengguna ${user.name} dihapus`);
    res.json({ success: true, message: 'User dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Admin/Owner reset password karyawan (tanpa perlu tahu password lama)
exports.resetPassword = async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 6)
      return res.status(400).json({ success: false, message: 'Password baru minimal 6 karakter' });

    const user = await User.findById(req.params.id).select('+password');
    if (!user) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });

    // Pastikan admin hanya bisa reset user di cabangnya sendiri
    if (!canManageUser(req.user, user))
      return res.status(403).json({ success: false, message: 'Tidak bisa reset password user ini' });

    user.password = newPassword;
    await user.save();
    await catatAktivitas(req.user, `Password ${user.name} diganti`);
    res.json({ success: true, message: `Password ${user.name} berhasil direset` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Karyawan ganti password sendiri (harus tahu password lama)
exports.changeMyPassword = async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!oldPassword || !newPassword)
      return res.status(400).json({ success: false, message: 'Password lama dan baru wajib diisi' });
    if (newPassword.length < 6)
      return res.status(400).json({ success: false, message: 'Password baru minimal 6 karakter' });

    const user = await User.findById(req.user._id).select('+password');
    const isMatch = await user.comparePassword(oldPassword);
    if (!isMatch)
      return res.status(400).json({ success: false, message: 'Password lama salah' });

    user.password = newPassword;
    await user.save();
    res.json({ success: true, message: 'Password berhasil diubah' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
