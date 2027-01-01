const User       = require('../models/User');
const Pengumuman = require('../models/Pengumuman');

// Naikkan setiap kali web dirilis / APK baru dipasang di kontera.id.
// Pasangannya di frontend: src/utils/versi.js dan android/app/build.gradle.
const TERBARU = { web: '1.10', apk: '1.9' };

const SEJAM     = 3600000;
const DUA_PEKAN = 14 * 24 * SEJAM;

// "1.10" lebih baru dari "1.9". Nomor kosong = aplikasi lama yang belum mengirim versinya.
function lebihLama(a, b) {
  if (!a) return true;
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  }
  return false;
}

// Header "X-Versi: apk/1.5" atau "web/1.5". APK lama tidak mengirimnya,
// tetapi dikenali dari alamat asalnya (https://localhost).
function bacaVersi(req) {
  const m = /^(web|apk)\/(\d{1,4}(?:\.\d{1,4}){1,2})$/.exec(req.headers['x-versi'] || '');
  if (m) return { jenis: m[1], nomor: m[2] };
  return { jenis: req.headers.origin === 'https://localhost' ? 'apk' : 'web', nomor: '' };
}

// Ditulis hanya saat versinya berubah atau sejam sekali. Gagal mencatat tidak mengganggu permintaannya.
function catatVersi(req) {
  const { jenis, nomor } = bacaVersi(req);
  const lama = req.user.versi?.[jenis];
  if (lama?.pada && (lama.nomor || '') === nomor && Date.now() - lama.pada < SEJAM) return;
  User.updateOne({ _id: req.user._id }, { $set: { [`versi.${jenis}`]: { nomor, pada: new Date() } } }, { timestamps: false }).catch(() => {});
}

async function versiTerbaru() {
  const p = await Pengumuman.find({ dari: 'developer', versiApk: { $nin: ['', null] } }).select('versiApk').lean();
  return { ...TERBARU, apk: p.reduce((t, x) => (lebihLama(t, x.versiApk) ? x.versiApk : t), TERBARU.apk) };
}

// Yang terakhir dipakai selalu ikut; yang lain hanya bila masih dipakai dua pekan ini.
function ringkasVersi(versi, terbaru) {
  return ['apk', 'web']
    .filter(j => versi?.[j]?.pada)
    .map(j => ({ jenis: j, nomor: versi[j].nomor || '', pada: versi[j].pada, lama: lebihLama(versi[j].nomor, terbaru[j]) }))
    .sort((a, b) => b.pada - a.pada)
    .filter((v, i) => i === 0 || Date.now() - v.pada < DUA_PEKAN);
}

module.exports = { lebihLama, bacaVersi, catatVersi, versiTerbaru, ringkasVersi };
