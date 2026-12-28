const crypto = require('crypto');
const mongoose = require('mongoose');
const PembayaranQris = require('../models/PembayaranQris');
const PengaturanPlatform = require('../models/PengaturanPlatform');
const AktivitasSuperadmin = require('../models/AktivitasSuperadmin');
const User = require('../models/User');
const midtrans = require('./midtrans');
const kabariSuperadmin = require('./kabariSuperadmin');
const { hitungTagihan } = require('./tagihan');
const { langgananPemilik, perpanjang } = require('./bayarLangganan');

const MENIT = 60000;
const UMUR_QR = 15;              // menit
const JEDA_TANYA = 8000;         // paling cepat menanyakan QR yang sama ke Midtrans
const JEDA_SAPU = 5 * MENIT;
const SELESAI = ['lunas', 'periksa', 'ditangani'];
const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;
const tunda = (ms) => new Promise(r => setTimeout(r, ms));

// Uang sudah dipastikan masuk. Langganan diperpanjang hanya kalau tagihannya masih sama dengan
// yang dilihat owner; kalau tidak, ditandai untuk superadmin supaya uangnya tidak hilang.
async function terimaUang(id, { cocok, dibayarPada }) {
  const tarif = await PengaturanPlatform.ambil();
  const sesi = await mongoose.startSession();
  let hasil = null;
  try {
    await sesi.withTransaction(async () => {
      hasil = null;
      const q = await PembayaranQris.findOneAndUpdate({ _id: id, status: { $nin: SELESAI } },
        { $set: { status: 'lunas', terbuka: false, tuntas: true, dibayarPada, alasan: '' } }, { new: true, session: sesi });
      if (!q) return; // sudah diproses oleh kabar yang lain
      const subs = await langgananPemilik(q.owner, sesi);
      const t = hitungTagihan(subs, tarif, { kini: q.dihitungPada });
      const alasan = !cocok ? 'Jumlah yang masuk berbeda dengan tagihan' : t.kode !== q.kode ? 'Tagihannya berubah setelah QR dibuat' : '';
      if (alasan) {
        await PembayaranQris.updateOne({ _id: id }, { $set: { status: 'periksa', alasan } }, { session: sesi });
        hasil = { q, alasan };
        return;
      }
      const owner = await User.findById(q.owner).select('name').session(sesi).lean();
      const jadi = await perpanjang({ t, bulan: q.bulan, jumlah: q.jumlah, owner: owner || { _id: q.owner, name: q.namaOwner }, langganan: t.ditagih[0].langganan, cara: 'qris', orderId: q.orderId, sesi });
      await PembayaranQris.updateOne({ _id: id }, { $set: { berlakuSampai: jadi.sampai } }, { session: sesi });
      hasil = { q, jadi };
    });
  } finally { await sesi.endSession(); }
  if (!hasil) return;
  const teks = hasil.jadi
    ? `Pembayaran QRIS ${hasil.jadi.nama} masuk, ${rupiah(hasil.q.jumlah)}, langganan diperpanjang otomatis`
    : `Pembayaran QRIS ${hasil.q.namaOwner} ${rupiah(hasil.q.jumlah)} perlu diperiksa: ${hasil.alasan.toLowerCase()}`;
  await AktivitasSuperadmin.create({ namaOleh: 'QRIS otomatis', teks: teks.slice(0, 300) }).catch(err => console.error('[qris] aktivitas:', err.message));
  kabariSuperadmin(hasil.jadi ? 'Pembayaran langganan masuk' : 'Pembayaran perlu diperiksa', teks, 'langganan');
}

// Menanyakan keadaan sebenarnya ke Midtrans. Isi kabar yang dikirim ke server tidak pernah dipercaya begitu saja.
async function periksa(q) {
  if (q.tuntas) return q;
  await PembayaranQris.updateOne({ _id: q._id }, { $set: { dicekPada: new Date() } });
  const s = await midtrans.status(q.orderId);
  const lewat = Date.now() - q.createdAt;
  const tutup = (status, tuntas) => PembayaranQris.updateOne({ _id: q._id, status: { $nin: SELESAI } }, { $set: { status, terbuka: false, tuntas } });
  if (s.kode === 404) {
    if (lewat > 60 * MENIT) await tutup('kedaluwarsa', true);
  } else if (s.order_id === q.orderId) {
    const st = s.transaction_status;
    if (['settlement', 'capture'].includes(st) && (!s.fraud_status || s.fraud_status === 'accept')) {
      const pada = new Date(`${String(s.settlement_time || '').replace(' ', 'T')}+07:00`);
      await terimaUang(q._id, { cocok: Number(s.gross_amount) === q.jumlah && (!s.currency || s.currency === 'IDR'), dibayarPada: isNaN(pada) ? new Date() : pada });
    } else if (st === 'expire') await tutup('kedaluwarsa', true);
    else if (['cancel', 'deny', 'failure'].includes(st)) await tutup('gagal', true);
  } else throw new Error(`jawaban status tidak dikenal (${s.kode})`);
  return PembayaranQris.findById(q._id).lean();
}

// QR lama dimatikan di Midtrans dulu, lalu ditanya lagi: bisa jadi baru saja dibayar.
async function hentikan(q) {
  await midtrans.hentikan(q.orderId);
  const k = await periksa(q);
  if (!SELESAI.includes(k.status)) await PembayaranQris.updateOne({ _id: q._id, status: { $nin: SELESAI } }, { $set: { status: 'kedaluwarsa', terbuka: false } });
  return k;
}

const masihBisa = (q, t) => q.status === 'menunggu' && q.kode === t.kode && q.jumlah === t.jumlah && q.kedaluwarsa - Date.now() > MENIT;

// Mengembalikan QR yang masih berlaku, atau membuat yang baru. null = tidak ada tagihan.
async function ambilQris(owner) {
  const tarif = await PengaturanPlatform.ambil();
  for (let coba = 0; coba < 20; coba += 1) {
    const kini = new Date();
    const t = hitungTagihan(await langgananPemilik(owner._id), tarif, { kini });
    if (!t.ditagih.length || t.jumlah < 1) return null;
    const lama = await PembayaranQris.findOne({ owner: owner._id, terbuka: true }).lean();
    if (lama) {
      if (lama.status === 'membuat' && kini - lama.createdAt < MENIT) { await tunda(700); continue; } // sedang dibuat permintaan lain
      if (masihBisa(lama, t)) return lama;
      const akhir = await hentikan(lama);
      if (SELESAI.includes(akhir.status)) return akhir; // ternyata sudah dibayar
      continue;
    }
    let q;
    try {
      q = await PembayaranQris.create({
        owner: owner._id, namaOwner: owner.name, orderId: `KTR-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        kode: t.kode, dihitungPada: kini, bulan: t.minBulan, jumlah: t.jumlah,
        rincian: t.ditagih.map(c => ({ c, kali: c.bulanKurang + t.minBulan })).filter(r => r.kali > 0)
          .map(({ c, kali }) => ({ nama: c.nama + (kali > 1 ? ` (${kali} bulan)` : ''), jumlah: c.harga * kali })),
      });
    } catch (err) { if (err.code === 11000) { await tunda(300); continue; } throw err; }
    try {
      const jadi = await midtrans.buatQris({ orderId: q.orderId, jumlah: q.jumlah, nama: `Langganan KonterA ${t.ditagih.length} cabang`, menit: UMUR_QR });
      return await PembayaranQris.findOneAndUpdate({ _id: q._id, status: 'membuat' }, { $set: { status: 'menunggu', ...jadi } }, { new: true }).lean()
        || await PembayaranQris.findById(q._id).lean();
    } catch (err) {
      await PembayaranQris.updateOne({ _id: q._id, status: 'membuat' }, { $set: { status: 'gagal', terbuka: false, alasan: err.message.slice(0, 200) } });
      throw err;
    }
  }
  throw new Error('QR lain masih dibuat');
}

const perluDitanya = (q) => !q.tuntas && ['menunggu', 'kedaluwarsa'].includes(q.status) && Date.now() - (q.dicekPada || 0) > JEDA_TANYA;

// Cadangan kalau kabar dari Midtrans tidak sampai.
async function sapu() {
  if (!midtrans.siap()) return;
  await PembayaranQris.updateMany({ tuntas: false, createdAt: { $lt: new Date(Date.now() - 3 * 1440 * MENIT) } }, { $set: { tuntas: true, terbuka: false } });
  const daftar = await PembayaranQris.find({ tuntas: false, createdAt: { $lt: new Date(Date.now() - MENIT) } }).sort('createdAt').limit(100).lean();
  for (const q of daftar) {
    try { await periksa(q); } catch (err) { console.error('[qris] pemeriksaan gagal:', err.message); }
  }
}
function mulaiPenyapuQris() {
  let jalan = false;
  const cek = async () => {
    if (jalan) return;
    jalan = true;
    try { await sapu(); } catch (err) { console.error('[qris]', err.message); } finally { jalan = false; }
  };
  setInterval(cek, JEDA_SAPU);
  cek();
}

module.exports = { ambilQris, periksa, perluDitanya, sapu, mulaiPenyapuQris };
