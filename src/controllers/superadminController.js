const mongoose = require('mongoose');
const User = require('../models/User');
const Cabang = require('../models/Cabang');
const Subscription = require('../models/Subscription');
const KritikSaran = require('../models/KritikSaran');
const PembayaranLangganan = require('../models/PembayaranLangganan');
const AktivitasSuperadmin = require('../models/AktivitasSuperadmin');
const PengaturanPlatform = require('../models/PengaturanPlatform');
const backup = require('../utils/backupOtomatis');
const { PILIHAN_BULAN, hitungTagihan, untukLayar } = require('../utils/tagihan');
const { perpanjang } = require('../utils/bayarLangganan');
const PembayaranQris = require('../models/PembayaranQris');
const BuktiTransfer = require('../models/BuktiTransfer');
const { kabariHasil } = require('../utils/buktiTransfer');
const { periksaPromo } = require('../utils/promo');
const { ukur } = require('../utils/kapasitasDb');
const { catatAktivitas } = require('../utils/aktivitas');

// Halaman superadmin hanya untuk melayani pelanggan aplikasi: tidak ada transaksi,
// omset, laba, atau saldo toko di sini.
const HARI = 86400000;
const WIB = 7 * 3600000;

const tolak = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const aman = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (err) { console.error('[superadmin]', err.message); res.status(500).json({ success: false, message: 'Terjadi gangguan di server' }); }
};
const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;
const tanggal = (d) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
const awalBulanWIB = (mundur = 0, dari = new Date()) => {
  const w = new Date(dari.getTime() + WIB);
  return new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth() - mundur, 1) - WIB);
};

// Urutan sekaligus daftar keadaan tagihan, lihat utils/tagihan.js. 'mati' = semua cabangnya dimatikan.
const URUTAN = ['menunggu', 'lewat', 'hampir', 'aktif', 'gratis', 'mati', 'tanpa'];

const LABEL_CABANG = { gratis: 'gratis', coba: 'gratis', aktif: 'aktif', menunggu: 'menunggu', mati: 'mati' };

async function kumpulkan() {
  const [cabangs, subs, users, tarif] = await Promise.all([
    Cabang.find().select('nama kode alamat telepon isActive owner createdAt').sort('createdAt').lean(),
    Subscription.find().sort('createdAt').lean(),
    User.find({ role: { $ne: 'superadmin' } }).select('name username email role cabang isActive lastLogin terakhirAktif createdAt').lean(),
    PengaturanPlatform.ambil(),
  ]);
  const subCabang = new Map(subs.map(s => [String(s.cabang), s]));
  const pemilik = new Map(users.filter(u => u.role === 'owner').map(u => [String(u._id), u]));
  const kelompok = new Map([...pemilik.keys()].map(id => [id, []]));
  cabangs.forEach(c => {
    const kunci = pemilik.has(String(c.owner)) ? String(c.owner) : `cabang-${c._id}`;
    if (!kelompok.has(kunci)) kelompok.set(kunci, []);
    kelompok.get(kunci).push(c);
  });

  const pelanggan = [...kelompok].map(([id, daftar]) => {
    const o = pemilik.get(id);
    const idCabang = new Set(daftar.map(c => String(c._id)));
    const orang = users.filter(u => String(u._id) === id || idCabang.has(String(u.cabang)));
    const aktifPada = orang.map(u => Math.max(+(u.terakhirAktif || 0), +(u.lastLogin || 0)));
    const langganan = daftar.map(c => subCabang.has(String(c._id)) && { ...subCabang.get(String(c._id)), cabang: c }).filter(Boolean);
    const tagihan = hitungTagihan(langganan, tarif);
    const perCabang = new Map(tagihan.semua.map(c => [String(c.cabang), c]));
    const isi = daftar.map(c => {
      const s = subCabang.get(String(c._id));
      const k = perCabang.get(String(c._id));
      return {
        _id: c._id, nama: c.nama, kode: c.kode, alamat: c.alamat, telepon: c.telepon, isActive: c.isActive, createdAt: c.createdAt,
        langganan: s?._id || null, keadaan: LABEL_CABANG[k?.keadaan] || 'tanpa', berlakuSampai: s?.expiredAt || null,
        harga: k?.harga ?? null, masaCoba: k?.keadaan === 'coba',
      };
    });
    const terakhir = Math.max(0, ...aktifPada);
    return {
      id, nama: daftar[0]?.nama || o?.name || '-',
      pemilik: o ? { _id: o._id, nama: o.name, username: o.username, email: o.email || '', isActive: o.isActive } : null,
      telepon: daftar.find(c => c.telepon)?.telepon || '',
      alamat: daftar.find(c => c.alamat)?.alamat || '',
      bergabung: o?.createdAt || daftar[0]?.createdAt || null,
      terakhirDibuka: terakhir ? new Date(terakhir) : null,
      jumlahPengguna: orang.length,
      keadaan: tagihan.keadaan,
      cabang: isi,
      // Harga kalau cabang yang sekarang gratis dijadikan berbayar.
      tagihan: { ...untukLayar(tagihan), berbayar: Object.fromEntries(tagihan.semua.filter(c => c.keadaan === 'gratis')
        .map(c => [c.langganan, untukLayar(hitungTagihan(langganan, tarif, { ikut: c.langganan }))])) },
    };
  }).sort((a, b) => new Date(b.bergabung || 0) - new Date(a.bergabung || 0));
  return { pelanggan, subs, jumlahCabang: cabangs.length, jumlahPengguna: users.length };
}

// Satu baris per pemilik, karena tagihannya satu untuk semua cabang.
const baris = (pelanggan) => pelanggan.filter(p => p.cabang.some(c => c.langganan)).map(p => ({
  _id: p.id, nama: p.nama, pemilik: p.pemilik?.nama || '', telepon: p.telepon, dibuat: p.bergabung,
  kodeCabang: p.cabang.map(c => `${c.nama} ${c.kode}`).join(' '),
  keadaan: p.keadaan, berlakuSampai: p.tagihan.tanggal, masaCoba: p.tagihan.coba, tagihan: p.tagihan,
})).sort((a, b) => URUTAN.indexOf(a.keadaan) - URUTAN.indexOf(b.keadaan)
  || new Date(a.berlakuSampai || 8.64e15) - new Date(b.berlakuSampai || 8.64e15));

exports.pelanggan = aman(async (req, res) => {
  const { pelanggan, jumlahCabang, jumlahPengguna } = await kumpulkan();
  res.json({ success: true, data: { pelanggan, jumlahCabang, jumlahPengguna } });
});

exports.langganan = aman(async (req, res) => {
  const [{ pelanggan }, harga, pembayaran, qrisPeriksa, transfer] = await Promise.all([
    kumpulkan(), PengaturanPlatform.ambil(),
    PembayaranLangganan.find().sort({ createdAt: -1 }).limit(1000).select('-oleh').lean(),
    PembayaranQris.find({ status: 'periksa' }).sort({ dibayarPada: -1 }).select('owner namaOwner orderId jumlah alasan dibayarPada').lean(),
    BuktiTransfer.find({ status: 'menunggu' }).sort({ createdAt: 1 }).select('owner namaOwner namaToko bank pengirim bulan jumlah jumlahCabang createdAt').lean(),
  ]);
  // Owner bisa transfer untuk 1-3 bulan, jadi konfirmasinya selalu punya pilihan itu.
  const durasi = [...new Set([...PILIHAN_BULAN, ...harga.durasi])].sort((a, b) => a - b);
  res.json({ success: true, data: { langganan: baris(pelanggan), hargaPerBulan: harga.hargaPerBulan, durasi, pembayaran, qrisPeriksa, transfer } });
});

exports.dashboard = aman(async (req, res) => {
  const awal = awalBulanWIB(11);
  const bulanIni = awalBulanWIB();
  const [{ pelanggan, jumlahCabang }, bayar, bayarBaru, pesan, pesanBaru] = await Promise.all([
    kumpulkan(),
    PembayaranLangganan.find({ createdAt: { $gte: awal } }).select('jumlah createdAt').lean(),
    PembayaranLangganan.find().sort({ createdAt: -1 }).limit(5).select('namaCabang jumlah createdAt').lean(),
    KritikSaran.find({ createdAt: { $gte: bulanIni } }).select('status').lean(),
    KritikSaran.find().sort({ createdAt: -1 }).limit(5).populate('owner', 'name').select('owner createdAt').lean(),
  ]);
  const bulan = Array.from({ length: 12 }, (_, i) => {
    const mulai = awalBulanWIB(11 - i);
    const akhir = awalBulanWIB(10 - i);
    return {
      bulan: new Date(mulai.getTime() + WIB).toISOString().slice(0, 7),
      toko: pelanggan.filter(p => p.bergabung && new Date(p.bergabung) < akhir).length,
      tokoBaru: pelanggan.filter(p => p.bergabung && new Date(p.bergabung) >= mulai && new Date(p.bergabung) < akhir).length,
      pemasukan: bayar.filter(b => b.createdAt >= mulai && b.createdAt < akhir).reduce((t, b) => t + b.jumlah, 0),
    };
  });
  const langganan = baris(pelanggan);
  const status = Object.fromEntries(URUTAN.slice(0, 5).map(k => [k, langganan.filter(l => l.keadaan === k).length]));
  const cadangan = backup.status();
  const kabar = [
    ...pelanggan.slice(0, 5).map(p => ({ jenis: 'toko', teks: `${p.nama} bergabung`, pada: p.bergabung })),
    ...bayarBaru.map(b => ({ jenis: 'bayar', teks: `Pembayaran ${b.namaCabang} ${rupiah(b.jumlah)}`, pada: b.createdAt })),
    ...pesanBaru.map(p => ({ jenis: 'pesan', teks: `${p.owner?.name || 'Pelanggan'} mengirim pesan`, pada: p.createdAt })),
    ...(cadangan.hari || []).filter(h => h.status === 'berhasil').slice(0, 1).map(h => ({ jenis: 'backup', teks: 'Data semua toko dicadangkan', pada: h.pada })),
  ].filter(k => k.pada).sort((a, b) => new Date(b.pada) - new Date(a.pada)).slice(0, 5);
  res.json({
    success: true,
    data: {
      jumlahToko: pelanggan.length, jumlahCabang, bulan, status,
      pesan: { selesai: 0, diproses: 0, baru: 0, ...pesan.reduce((o, p) => ({ ...o, [p.status]: (o[p.status] || 0) + 1 }), {}) },
      segeraHabis: langganan.filter(l => ['lewat', 'hampir', 'aktif'].includes(l.keadaan) && l.berlakuSampai).slice(0, 4),
      kabar,
    },
  });
});

// Satu konfirmasi berlaku untuk semua cabang pemilik langganan ini.
exports.konfirmasi = aman(async (req, res) => {
  const id = req.params.subscriptionId;
  if (!mongoose.isValidObjectId(id)) return tolak(res, 'Langganan tidak ditemukan', 404);
  const bulan = Number(req.body.bulan ?? 1);
  if (!Number.isInteger(bulan) || bulan < 0 || bulan > 24) return tolak(res, 'Lama langganan harus 1 sampai 24 bulan');
  if (req.body.jumlah !== undefined && !(Number.isInteger(Number(req.body.jumlah)) && Number(req.body.jumlah) >= 0 && Number(req.body.jumlah) <= 100000000)) return tolak(res, 'Jumlah pembayaran tidak valid');
  const tarif = await PengaturanPlatform.ambil();

  const sesi = await mongoose.startSession();
  let hasil = null;
  try {
    await sesi.withTransaction(async () => {
      hasil = null;
      const target = await Subscription.findById(id).populate('owner', 'name').session(sesi).lean();
      if (!target) { hasil = { salah: 'Langganan tidak ditemukan', kode: 404 }; return; }
      const subs = await Subscription.find(target.owner ? { owner: target.owner._id } : { _id: target._id })
        .populate('cabang', 'nama isActive').session(sesi).lean();
      const kini = new Date();
      const t = hitungTagihan(subs, tarif, { kini, ikut: target._id });
      if (!t.ditagih.length) { hasil = { salah: 'Tidak ada cabang yang perlu dibayar', kode: 404 }; return; }
      // Layar mengirim tagihan yang dilihatnya. Kalau sudah berubah, berarti tombolnya tertekan dua kali.
      const beda = req.body.kode !== undefined ? req.body.kode !== t.kode
        : req.body.sebelum !== undefined && +new Date(req.body.sebelum || 0) !== +(target.expiredAt || 0);
      if (beda) { hasil = { salah: 'Tagihan ini sudah berubah atau sudah dikonfirmasi. Muat ulang untuk melihat yang terbaru.', kode: 409 }; return; }
      if (bulan < t.minBulan) { hasil = { salah: 'Lama langganan harus 1 sampai 24 bulan', kode: 400 }; return; }

      const jumlah = req.body.jumlah === undefined ? t.kurang + t.perBulan * bulan : Number(req.body.jumlah);
      hasil = await perpanjang({ t, bulan, jumlah, owner: target.owner, langganan: target._id, oleh: req.user._id, sesi, kini });
      // Bukti transfer yang masih menunggu ikut selesai, supaya tidak diterima sekali lagi.
      if (target.owner) hasil.bukti = await BuktiTransfer.findOneAndUpdate({ owner: target.owner._id, status: 'menunggu' },
        { $set: { status: 'diterima', jumlah: jumlah || 1, bulan, diputusPada: new Date(), berlakuSampai: hasil.sampai } }, { new: true, session: sesi }).lean();
    });
  } finally { await sesi.endSession(); }
  if (hasil.salah) return tolak(res, hasil.salah, hasil.kode);
  if (hasil.bukti) kabariHasil(hasil.bukti);
  await catatAktivitas(req.user, `Pembayaran ${hasil.nama} dikonfirmasi, ${bulan ? `${bulan} bulan` : 'susulan cabang'}, ${rupiah(hasil.jumlah)}`);
  res.json({ success: true, message: `${hasil.nama} aktif sampai ${tanggal(hasil.sampai)}`, data: await Subscription.findById(id).lean() });
});

// Uang QRIS yang tidak bisa dicocokkan otomatis, setelah superadmin membereskannya.
exports.qrisDitangani = aman(async (req, res) => {
  const q = mongoose.isValidObjectId(req.params.id) && await PembayaranQris.findOneAndUpdate({ _id: req.params.id, status: 'periksa' }, { $set: { status: 'ditangani' } });
  if (!q) return tolak(res, 'Pembayaran ini sudah ditangani', 409);
  await catatAktivitas(req.user, `Pembayaran QRIS ${q.namaOwner} ${rupiah(q.jumlah)} ditandai sudah ditangani`);
  res.json({ success: true, message: 'Ditandai sudah ditangani' });
});

exports.jadikanGratis = aman(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Langganan tidak ditemukan', 404);
  const sub = await Subscription.findByIdAndUpdate(req.params.id, { $set: { status: 'gratis', expiredAt: null }, $unset: { menungguBayar: 1, sebelumMati: 1 } }, { new: true }).populate('cabang', 'nama');
  if (!sub) return tolak(res, 'Langganan tidak ditemukan', 404);
  if (sub.cabang) await Cabang.updateOne({ _id: sub.cabang._id }, { $set: { isActive: true } });
  await catatAktivitas(req.user, `${sub.cabang?.nama || 'Toko'} dijadikan gratis`);
  res.json({ success: true, message: `${sub.cabang?.nama || 'Toko'} sekarang gratis` });
});

const hargaUntukLayar = async () => {
  const { hargaPerBulan, normalPertama, normalTambahan, hargaPertama, hargaTambahan, promo, promoAktif, durasi } = await PengaturanPlatform.ambil();
  return { hargaPerBulan, normalPertama, normalTambahan, hargaPertama, hargaTambahan, promo, promoAktif, durasi };
};
exports.ambilHarga = aman(async (req, res) => {
  res.json({ success: true, data: await hargaUntukLayar() });
});

exports.simpanPromo = aman(async (req, res) => {
  const { promo, salah } = periksaPromo(req.body?.promo);
  if (salah) return tolak(res, salah);
  await PengaturanPlatform.updateOne({ _id: 'platform' }, { $set: { promo } }, { upsert: true });
  await catatAktivitas(req.user, `Promo langganan diubah: ${promo.map(p => `${p.nama} ${p.persen}% (${tanggal(p.mulai)} sampai ${tanggal(p.sampai)})`).join(', ') || 'tidak ada promo'}`.slice(0, 300));
  res.json({ success: true, data: await hargaUntukLayar() });
});

// Tanpa login, untuk halaman depan dan tanya jawab.
exports.hargaPublik = aman(async (req, res) => {
  const { normalPertama, normalTambahan, hargaPertama, hargaTambahan, promoAktif } = await PengaturanPlatform.ambil();
  res.json({ success: true, data: { normalPertama, normalTambahan, hargaPertama, hargaTambahan, promo: promoAktif } });
});

exports.simpanHarga = aman(async (req, res) => {
  const lama = await PengaturanPlatform.ambil();
  // Aplikasi lama mengirim harga sesudah potongan. Jangan sampai tersimpan sebagai harga normal.
  if (req.body.normalPertama === undefined) return tolak(res, 'Pengaturan harga sudah berubah. Perbarui atau muat ulang aplikasi dulu.');
  const [hargaPerBulan, normalPertama, normalTambahan] = ['hargaPerBulan', 'normalPertama', 'normalTambahan'].map(k => Number(req.body[k] ?? lama[k]));
  if (![hargaPerBulan, normalPertama, normalTambahan].every(h => Number.isInteger(h) && h >= 1000 && h <= 10000000)) return tolak(res, 'Harga per bulan minimal Rp 1.000');
  const durasi = [...new Set((Array.isArray(req.body.durasi) ? req.body.durasi : []).map(Number))].sort((a, b) => a - b);
  if (!durasi.length || durasi.length > 6 || !durasi.every(n => Number.isInteger(n) && n >= 1 && n <= 24)) return tolak(res, 'Isi 1 sampai 6 pilihan lama langganan, masing-masing 1 sampai 24 bulan');
  await PengaturanPlatform.updateOne({ _id: 'platform' }, { $set: { hargaPerBulan, normalPertama, normalTambahan, durasi } }, { upsert: true });
  await catatAktivitas(req.user, `Harga langganan diubah: harga normal cabang pertama ${rupiah(normalPertama)}, cabang tambahan ${rupiah(normalTambahan)}, toko lama ${rupiah(hargaPerBulan)} per bulan`);
  res.json({ success: true, data: await hargaUntukLayar() });
});

exports.kapasitas = aman(async (req, res) => { res.json({ success: true, data: await ukur() }); });

exports.aktivitas = aman(async (req, res) => {
  res.json({ success: true, data: await AktivitasSuperadmin.find().sort({ createdAt: -1 }).limit(30).select('teks namaOleh createdAt').lean() });
});
