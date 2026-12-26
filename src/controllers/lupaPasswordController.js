// Kode lewat email untuk Owner: lupa password (kode, tiket, password baru) dan ganti email akun.
const crypto = require('crypto');
const User = require('../models/User');
const KodeReset = require('../models/KodeReset');
const PerangkatNotif = require('../models/PerangkatNotif');
const { siapkanPengirim } = require('../utils/kirimEmail');

const MENIT       = 60 * 1000;
const UMUR        = 10 * MENIT;       // umur kode, dan umur tiket sesudahnya
const JEDA        = 50 * 1000;        // layar menghitung 60 detik, server sedikit lebih longgar
const JENDELA     = 3 * 60 * MENIT;
const MAKS_KIRIM  = 5;                // per email dalam satu jendela
const MAKS_SALAH  = 5;                // per kode

const FORMAT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hash = (jenis, email, isi) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${jenis}|${email}|${isi}`).digest('hex');
const samaPersis = (a, b) => !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const rapikan = (email) => (typeof email === 'string' ? email.toLowerCase().trim().slice(0, 200) : '');
const amanHtml = (t) => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const gagal = (res, status, message) => res.status(status).json({ success: false, message });

const isiEmail = (nama, kode, guna = 'mengganti password akun KonterA Anda', akhir = 'Password Anda tidak berubah.') => ({
  subject: `${kode} adalah kode KonterA Anda`,
  text: `Halo ${nama}, ini kode untuk ${guna}: ${kode}\n\n`
    + 'Berlaku 10 menit dan hanya bisa dipakai sekali. Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari KonterA.\n\n'
    + 'Kalau Anda tidak meminta kode ini, abaikan saja. ' + akhir,
  html: `<div style="background:#eaf1ff;padding:24px 12px;font-family:Arial,sans-serif;color:#0c1e42;font-size:16px;line-height:1.55">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:24px">
<img src="https://kontera.id/logo-kontera.png" alt="KonterA" width="120" style="display:block;margin:0 0 16px">
<p style="margin:0 0 14px">Halo ${amanHtml(nama)}, ini kode untuk ${guna}.</p>
<div style="background:#eaf1ff;border-radius:12px;padding:18px 8px;text-align:center;font-size:34px;font-weight:bold;letter-spacing:7px;color:#06276e">${kode}</div>
<p style="margin:14px 0">Berlaku 10 menit dan hanya bisa dipakai sekali. Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari KonterA.</p>
<p style="margin:0;font-size:14px;color:#4a5b80">Kalau Anda tidak meminta kode ini, abaikan saja. ${akhir}</p>
</div></div>`,
});

// Mengambil jatah kirim secara atomik, supaya permintaan bersamaan tidak lolos dari batas.
async function ambilJatah(email, isi) {
  const kini = Date.now();
  await KodeReset.updateOne({ email }, { $setOnInsert: { jumlah: 0, salah: 0, hapusPada: new Date(kini + JENDELA) } }, { upsert: true })
    .catch(err => { if (err.code !== 11000) throw err; });
  const bersih = { ...isi, salah: 0, terakhir: new Date(kini), berlaku: new Date(kini + UMUR), hapusPada: new Date(kini + JENDELA) };
  const buang = { tiketHash: 1, tiketBerlaku: 1 };
  const jeda = { $or: [{ terakhir: null }, { terakhir: { $lte: new Date(kini - JEDA) } }] };
  // Jendela lama sudah lewat: mulai hitungan baru. Kalau tidak, tambah satu selama belum penuh.
  return await KodeReset.findOneAndUpdate(
    { email, $and: [jeda, { $or: [{ mulai: null }, { mulai: { $lte: new Date(kini - JENDELA) } }] }] },
    { $set: { ...bersih, mulai: new Date(kini), jumlah: 1 }, $unset: buang }, { new: true })
  || KodeReset.findOneAndUpdate(
    { email, ...jeda, mulai: { $gt: new Date(kini - JENDELA) }, jumlah: { $lt: MAKS_KIRIM } },
    { $set: bersih, $inc: { jumlah: 1 }, $unset: buang }, { new: true });
}

exports.mintaKode = async (req, res) => {
  try {
    const email = rapikan(req.body.email);
    if (!FORMAT_EMAIL.test(email)) return gagal(res, 400, 'Format email tidak valid');
    const kirim = siapkanPengirim();
    if (!kirim) return gagal(res, 503, 'Reset lewat email belum tersedia. Hubungi bantuan KonterA.');

    const user = await User.findOne({ email, role: 'owner', isActive: true }).select('name');
    const kode = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    const jatah = await ambilJatah(email, { user: user?._id || null, kodeHash: hash('kode', email, kode) });
    if (!jatah) return gagal(res, 429, 'Terlalu sering meminta kode. Tunggu beberapa saat lalu coba lagi.');

    // Tidak ditunggu: lamanya pengiriman bisa membocorkan email mana yang terdaftar.
    if (user) kirim({ to: email, ...isiEmail(user.name, kode) })
      .catch(err => console.error('[lupa-password] email gagal dikirim:', err.code || '', err.responseCode || ''));
    res.json({ success: true, message: 'Kalau email ini terdaftar sebagai Owner, kode sudah dikirim.' });
  } catch (err) { gagal(res, 500, 'Gagal memproses. Coba lagi.'); }
};

exports.cekKode = async (req, res) => {
  try {
    const email = rapikan(req.body.email);
    const kode = typeof req.body.kode === 'string' ? req.body.kode.trim() : '';
    if (!FORMAT_EMAIL.test(email) || !/^\d{6}$/.test(kode)) return gagal(res, 400, 'Masukkan 6 angka dari email');

    // Percobaan dihitung sebelum dicocokkan, supaya tebakan bersamaan tetap terbatas.
    const data = await KodeReset.findOneAndUpdate(
      { email, kodeHash: { $ne: null }, berlaku: { $gt: new Date() }, salah: { $lt: MAKS_SALAH } }, { $inc: { salah: 1 } }, { new: true });
    if (!data) return gagal(res, 410, 'Kode sudah tidak berlaku. Minta kode baru.');
    if (!data.user || !samaPersis(data.kodeHash, hash('kode', email, kode))) {
      const sisa = MAKS_SALAH - data.salah;
      return sisa > 0 ? gagal(res, 400, `Kode salah. Sisa ${sisa} kali percobaan.`) : gagal(res, 410, 'Kode salah 5 kali. Minta kode baru.');
    }
    const tiket = crypto.randomBytes(32).toString('hex');
    const tukar = await KodeReset.updateOne({ _id: data._id, kodeHash: data.kodeHash },
      { $set: { tiketHash: hash('tiket', email, tiket), tiketBerlaku: new Date(Date.now() + UMUR) }, $unset: { kodeHash: 1 } });
    if (!tukar.modifiedCount) return gagal(res, 410, 'Kode sudah dipakai. Minta kode baru.');
    res.json({ success: true, tiket });
  } catch (err) { gagal(res, 500, 'Gagal memproses. Coba lagi.'); }
};

exports.passwordBaru = async (req, res) => {
  try {
    const email = rapikan(req.body.email);
    const { tiket, password } = req.body;
    if (typeof password !== 'string' || password.length < 6 || password.length > 200) return gagal(res, 400, 'Password minimal 6 karakter');
    if (!email || typeof tiket !== 'string') return gagal(res, 410, 'Waktu habis. Minta kode baru.');

    const data = await KodeReset.findOneAndUpdate(
      { email, tiketHash: hash('tiket', email, tiket), tiketBerlaku: { $gt: new Date() } }, { $unset: { tiketHash: 1, tiketBerlaku: 1 } });
    const user = data?.user && await User.findOne({ _id: data.user, email, role: 'owner', isActive: true });
    if (!user) return gagal(res, 410, 'Waktu habis. Minta kode baru.');

    user.password = password;
    user.sesiSejak = new Date(); // login lama di HP lain tidak berlaku lagi (lihat middleware/auth.js)
    await user.save({ validateModifiedOnly: true });
    await PerangkatNotif.deleteMany({ user: user._id });
    res.json({ success: true, message: 'Password sudah diganti. Silakan masuk.' });
  } catch (err) { gagal(res, 500, 'Gagal menyimpan. Minta kode baru lalu coba lagi.'); }
};

// ── Ganti email akun (Owner yang sedang masuk) ──
// Catatannya memakai kunci per akun, bukan alamat email, jadi terpisah dari lupa password.
const kunciGanti = (user) => `ganti:${user._id}`;
const DIPAKAI = 'Email ini sudah dipakai akun lain';

exports.mintaGantiEmail = async (req, res) => {
  try {
    const email = rapikan(req.body.email);
    const { password } = req.body;
    if (!FORMAT_EMAIL.test(email)) return gagal(res, 400, 'Format email tidak valid');
    if (typeof password !== 'string' || !password) return gagal(res, 400, 'Password wajib diisi');

    const user = await User.findById(req.user._id).select('+password');
    if (!(await user.comparePassword(password))) return gagal(res, 400, 'Password salah');
    if (user.email === email) return gagal(res, 400, 'Email ini sudah terpasang di akun Anda');
    if (await User.exists({ email })) return gagal(res, 409, DIPAKAI);
    const kirim = siapkanPengirim();
    if (!kirim) return gagal(res, 503, 'Pengiriman email belum tersedia. Hubungi bantuan KonterA.');

    const kode = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    const jatah = await ambilJatah(kunciGanti(user), { user: user._id, emailBaru: email, kodeHash: hash('ganti', email, kode) });
    if (!jatah) return gagal(res, 429, 'Terlalu sering meminta kode. Tunggu beberapa saat lalu coba lagi.');
    try {
      await kirim({ to: email, ...isiEmail(user.name, kode, 'memasang email ini di akun KonterA Anda', 'Tidak ada yang berubah.') });
    } catch (err) {
      console.error('[ganti-email] email gagal dikirim:', err.code || '', err.responseCode || '');
      return gagal(res, 502, 'Kode tidak bisa dikirim ke email itu. Periksa alamatnya, lalu coba lagi sebentar lagi.');
    }
    res.json({ success: true, message: 'Kode sudah dikirim ke email baru.' });
  } catch (err) { gagal(res, 500, 'Gagal memproses. Coba lagi.'); }
};

exports.simpanGantiEmail = async (req, res) => {
  try {
    const kode = typeof req.body.kode === 'string' ? req.body.kode.trim() : '';
    if (!/^\d{6}$/.test(kode)) return gagal(res, 400, 'Masukkan 6 angka dari email');

    const data = await KodeReset.findOneAndUpdate(
      { email: kunciGanti(req.user), kodeHash: { $ne: null }, berlaku: { $gt: new Date() }, salah: { $lt: MAKS_SALAH } },
      { $inc: { salah: 1 } }, { new: true });
    if (!data) return gagal(res, 410, 'Kode sudah tidak berlaku. Minta kode baru.');
    if (!samaPersis(data.kodeHash, hash('ganti', data.emailBaru, kode))) {
      const sisa = MAKS_SALAH - data.salah;
      return sisa > 0 ? gagal(res, 400, `Kode salah. Sisa ${sisa} kali percobaan.`) : gagal(res, 410, 'Kode salah 5 kali. Minta kode baru.');
    }
    const tukar = await KodeReset.updateOne({ _id: data._id, kodeHash: data.kodeHash }, { $unset: { kodeHash: 1 } });
    if (!tukar.modifiedCount) return gagal(res, 410, 'Kode sudah dipakai. Minta kode baru.');

    const email = data.emailBaru;
    if (await User.exists({ email, _id: { $ne: req.user._id } })) return gagal(res, 409, DIPAKAI);
    const lama = await User.findOneAndUpdate({ _id: req.user._id, role: 'owner' }, { $set: { email } });

    // Pemilik email lama diberi tahu, kalau-kalau bukan dia yang mengganti.
    const kirim = lama.email && siapkanPengirim();
    if (kirim) {
      const pesan = `Halo ${lama.name}, email akun KonterA Anda baru saja diganti. Email ini tidak lagi dipakai untuk masuk atau Lupa password.\n\n`
        + 'Kalau bukan Anda yang menggantinya, segera ganti password dan hubungi bantuan KonterA.';
      kirim({ to: lama.email, subject: 'Email akun KonterA Anda diganti', text: pesan })
        .catch(err => console.error('[ganti-email] pemberitahuan gagal dikirim:', err.code || '', err.responseCode || ''));
    }
    res.json({ success: true, email, message: 'Email akun sudah disimpan.' });
  } catch (err) {
    if (err.code === 11000) return gagal(res, 409, DIPAKAI);
    gagal(res, 500, 'Gagal menyimpan. Minta kode baru lalu coba lagi.');
  }
};
