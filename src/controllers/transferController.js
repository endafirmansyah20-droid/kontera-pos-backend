const mongoose = require('mongoose');
const multer = require('multer');
const BuktiTransfer = require('../models/BuktiTransfer');
const PengaturanPlatform = require('../models/PengaturanPlatform');
const User = require('../models/User');
const REKENING = require('../utils/rekening');
const bukti = require('../utils/buktiTransfer');
const kabariSuperadmin = require('../utils/kabariSuperadmin');
const { hitungTagihan } = require('../utils/tagihan');
const { langgananPemilik, perpanjang } = require('../utils/bayarLangganan');
const { catatAktivitas } = require('../utils/aktivitas');

const tolak = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const aman = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (err) { console.error('[transfer]', err.message); if (!res.headersSent) tolak(res, 'Terjadi gangguan di server', 500); }
};
const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;
const tanggal = (d) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
const SUDAH_ADA = 'Bukti transfer Anda sudah kami terima dan sedang dicek';

const unggah = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 1 } }).single('foto');
exports.terimaFoto = (req, res, next) => unggah(req, res, (err) => {
  if (!err) return next();
  return tolak(res, err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran foto terlalu besar, maksimal 3 MB' : 'Foto tidak bisa dibaca');
});

// ── Owner ──
exports.kirim = aman(async (req, res) => {
  const { bank } = req.body;
  const pengirim = String(req.body.pengirim || '').trim().replace(/\s+/g, ' ');
  if (!REKENING.some(r => r.bank === bank)) return tolak(res, 'Pilih bank tujuan transfer');
  if (pengirim.length < 2 || pengirim.length > 60) return tolak(res, 'Isi nama pengirim sesuai rekening');
  const jenis = bukti.jenisFoto(req.file?.buffer);
  if (!jenis) return tolak(res, 'Lampirkan foto bukti transfer (JPG, PNG, atau WebP)');
  const owner = req.user;
  if (await BuktiTransfer.exists({ owner: owner._id, status: 'menunggu' })) return tolak(res, SUDAH_ADA, 409);

  const kini = new Date();
  const t = hitungTagihan(await langgananPemilik(owner._id), await PengaturanPlatform.ambil(kini), { kini });
  if (!t.ditagih.length || t.jumlah < 1) return tolak(res, 'Tidak ada tagihan yang perlu dibayar');
  const p = t.pilihan.find(x => x.bulan === Number(req.body.bulan));
  if (!p || p.jumlah !== Number(req.body.jumlah)) return tolak(res, 'Tagihan Anda baru saja berubah. Muat ulang halaman ini untuk melihat yang terbaru.', 409);

  const foto = await bukti.simpanFoto(req.file.buffer, jenis);
  let b;
  try {
    b = await BuktiTransfer.create({
      owner: owner._id, namaOwner: owner.name, namaToko: t.ditagih[0].nama, bank, pengirim, foto,
      kode: t.kode, dihitungPada: kini, bulan: p.bulan, jumlah: p.jumlah, jumlahCabang: t.ditagih.length,
    });
  } catch (err) {
    await bukti.hapusFoto(foto);
    if (err.code === 11000) return tolak(res, SUDAH_ADA, 409); // tombol tertekan dua kali
    throw err;
  }
  kabariSuperadmin('Bukti transfer masuk', `${b.namaToko}, ${rupiah(b.jumlah)} ke ${bank} dari ${pengirim}. Tolong dicek.`, 'langganan');
  res.json({ success: true, message: 'Bukti transfer terkirim', data: await bukti.untukOwner(owner._id) });
});

// ── Superadmin ──
exports.foto = aman(async (req, res) => {
  const b = mongoose.isValidObjectId(req.params.id) && await BuktiTransfer.findById(req.params.id).select('foto').lean();
  if (!b) return tolak(res, 'Bukti transfer tidak ditemukan', 404);
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(bukti.lokasiFoto(b.foto), { dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) tolak(res, 'Foto tidak ditemukan', 404); });
});

exports.terima = aman(async (req, res) => {
  const { id } = req.params;
  const awal = mongoose.isValidObjectId(id) && await BuktiTransfer.findById(id).lean();
  if (!awal) return tolak(res, 'Bukti transfer tidak ditemukan', 404);
  // Harga saat bukti dikirim: promo yang berganti sebelum dicek tidak mengubah tagihannya.
  const tarif = await PengaturanPlatform.ambil(awal.dihitungPada);
  const sesi = await mongoose.startSession();
  let hasil = null;
  try {
    await sesi.withTransaction(async () => {
      hasil = null;
      const b = await BuktiTransfer.findOneAndUpdate({ _id: id, status: 'menunggu' }, { $set: { status: 'diterima', diputusPada: new Date() } }, { new: true, session: sesi });
      if (!b) { hasil = { salah: 'Bukti transfer ini sudah diproses' }; return; }
      const t = hitungTagihan(await langgananPemilik(b.owner, sesi), tarif, { kini: b.dihitungPada });
      if (t.kode !== b.kode) {
        hasil = { salah: 'Tagihan toko ini berubah setelah buktinya dikirim. Buka tokonya di daftar, lalu pakai Konfirmasi pembayaran.' };
        throw Object.assign(new Error('batal'), { batal: true });
      }
      const owner = await User.findById(b.owner).select('name').session(sesi).lean();
      const jadi = await perpanjang({
        t, bulan: b.bulan, jumlah: b.jumlah, owner: owner || { _id: b.owner, name: b.namaOwner }, langganan: t.ditagih[0].langganan, oleh: req.user._id, sesi,
        ...(b.bulan === 0 && { kini: b.dihitungPada }), // susulan menyamakan tanggal, tidak menambah bulan
      });
      b.berlakuSampai = jadi.sampai;
      await b.save({ session: sesi });
      hasil = { b: b.toObject(), jadi };
    });
  } catch (err) { if (!err.batal) throw err; } finally { await sesi.endSession(); }
  if (hasil.salah) return tolak(res, hasil.salah, 409);
  await catatAktivitas(req.user, `Transfer ${hasil.jadi.nama} diterima, ${hasil.b.bulan ? `${hasil.b.bulan} bulan` : 'susulan cabang'}, ${rupiah(hasil.b.jumlah)}`);
  bukti.kabariHasil(hasil.b);
  res.json({ success: true, message: `${hasil.jadi.nama} aktif sampai ${tanggal(hasil.jadi.sampai)}` });
});

exports.tolak = aman(async (req, res) => {
  const alasan = String(req.body?.alasan || '').trim().replace(/\s+/g, ' ').replace(/\.+$/, '');
  if (alasan.length < 3 || alasan.length > 200) return tolak(res, 'Isi alasan penolakan');
  const b = mongoose.isValidObjectId(req.params.id) && await BuktiTransfer.findOneAndUpdate({ _id: req.params.id, status: 'menunggu' },
    { $set: { status: 'ditolak', alasan, diputusPada: new Date() } }, { new: true }).lean();
  if (!b) return tolak(res, 'Bukti transfer ini sudah diproses', 409);
  await catatAktivitas(req.user, `Bukti transfer ${b.namaToko} ${rupiah(b.jumlah)} ditolak: ${alasan}`.slice(0, 300));
  bukti.kabariHasil(b);
  res.json({ success: true, message: 'Bukti transfer ditolak, owner sudah diberi tahu' });
});
