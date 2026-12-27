const mongoose = require('mongoose');
const User = require('../models/User');
const Cabang = require('../models/Cabang');
const Subscription = require('../models/Subscription');
const KritikSaran = require('../models/KritikSaran');
const PembayaranLangganan = require('../models/PembayaranLangganan');
const AktivitasSuperadmin = require('../models/AktivitasSuperadmin');
const PengaturanPlatform = require('../models/PengaturanPlatform');
const backup = require('../utils/backupOtomatis');
const { hargaUntuk, masaCoba } = require('../utils/tarif');
const { ukur } = require('../utils/kapasitasDb');
const { catatAktivitas } = require('../utils/aktivitas');

// Halaman superadmin hanya untuk melayani pelanggan aplikasi: tidak ada transaksi,
// omset, laba, atau saldo toko di sini.
const HARI = 86400000;
const WIB = 7 * 3600000;
const HAMPIR_HABIS = 7; // hari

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

// 'menunggu' | 'lewat' | 'hampir' | 'aktif' | 'gratis' | 'tanpa'
function keadaan(sub, kini = new Date()) {
  if (!sub) return 'tanpa';
  if (sub.status === 'gratis' && (!masaCoba(sub) || sub.expiredAt - kini > HAMPIR_HABIS * HARI)) return 'gratis';
  if (sub.status === 'nonaktif') return 'menunggu';
  if (!sub.expiredAt) return 'aktif';
  if (sub.expiredAt < kini) return 'lewat';
  return sub.expiredAt - kini <= HAMPIR_HABIS * HARI ? 'hampir' : 'aktif';
}
const URUTAN = ['menunggu', 'lewat', 'hampir', 'aktif', 'gratis', 'tanpa'];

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
    const isi = daftar.map(c => {
      const s = subCabang.get(String(c._id));
      return {
        _id: c._id, nama: c.nama, kode: c.kode, alamat: c.alamat, telepon: c.telepon, isActive: c.isActive, createdAt: c.createdAt,
        langganan: s?._id || null, keadaan: keadaan(s), berlakuSampai: s?.expiredAt || null,
        harga: s ? hargaUntuk(s, tarif) : null, masaCoba: masaCoba(s),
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
      keadaan: URUTAN.find(k => isi.some(c => c.keadaan === k)) || 'tanpa',
      cabang: isi,
    };
  }).sort((a, b) => new Date(b.bergabung || 0) - new Date(a.bergabung || 0));
  return { pelanggan, subs, jumlahCabang: cabangs.length, jumlahPengguna: users.length };
}

const baris = (pelanggan) => pelanggan.flatMap(p => p.cabang.filter(c => c.langganan).map(c => ({
  _id: c.langganan, cabang: c._id, nama: c.nama, kode: c.kode, pemilik: p.pemilik?.nama || '', telepon: c.telepon || p.telepon,
  keadaan: c.keadaan, berlakuSampai: c.berlakuSampai, harga: c.harga, masaCoba: c.masaCoba, dibuat: c.createdAt,
}))).sort((a, b) => URUTAN.indexOf(a.keadaan) - URUTAN.indexOf(b.keadaan)
  || new Date(a.berlakuSampai || 8.64e15) - new Date(b.berlakuSampai || 8.64e15));

exports.pelanggan = aman(async (req, res) => {
  const { pelanggan, jumlahCabang, jumlahPengguna } = await kumpulkan();
  res.json({ success: true, data: { pelanggan, jumlahCabang, jumlahPengguna } });
});

exports.langganan = aman(async (req, res) => {
  const [{ pelanggan }, harga, pembayaran] = await Promise.all([
    kumpulkan(), PengaturanPlatform.ambil(),
    PembayaranLangganan.find().sort({ createdAt: -1 }).limit(1000).select('-owner -oleh').lean(),
  ]);
  res.json({ success: true, data: { langganan: baris(pelanggan), hargaPerBulan: harga.hargaPerBulan, durasi: harga.durasi, pembayaran } });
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

// Tanggal 31 ditambah sebulan menjadi akhir bulan berikutnya, bukan meloncat ke awal bulan sesudahnya.
function tambahBulan(dari, n) {
  const d = new Date(dari.getTime() + WIB);
  const tgl = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(Math.min(tgl, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return new Date(d.getTime() - WIB);
}

exports.konfirmasi = aman(async (req, res) => {
  const id = req.params.subscriptionId;
  if (!mongoose.isValidObjectId(id)) return tolak(res, 'Langganan tidak ditemukan', 404);
  const bulan = Number(req.body.bulan ?? 1);
  if (!Number.isInteger(bulan) || bulan < 1 || bulan > 24) return tolak(res, 'Lama langganan harus 1 sampai 24 bulan');
  const sub = await Subscription.findById(id).populate('cabang', 'nama').populate('owner', 'name').lean();
  if (!sub?.cabang) return tolak(res, 'Langganan tidak ditemukan', 404);
  const harga = hargaUntuk(sub, await PengaturanPlatform.ambil());
  const jumlah = req.body.jumlah === undefined ? harga * bulan : Number(req.body.jumlah);
  if (!Number.isInteger(jumlah) || jumlah < 0 || jumlah > 100000000) return tolak(res, 'Jumlah pembayaran tidak valid');
  // Layar mengirim masa berlaku yang dilihatnya. Kalau sudah berubah, berarti tombolnya tertekan dua kali.
  if (req.body.sebelum !== undefined && +new Date(req.body.sebelum || 0) !== +(sub.expiredAt || 0)) {
    return tolak(res, 'Pembayaran ini sudah dikonfirmasi. Muat ulang untuk melihat masa berlakunya.', 409);
  }
  const kini = new Date();
  const sampai = tambahBulan(sub.expiredAt && sub.expiredAt > kini ? sub.expiredAt : kini, bulan);

  const sesi = await mongoose.startSession();
  let berubah = null;
  try {
    await sesi.withTransaction(async () => {
      berubah = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: sub.status, expiredAt: sub.expiredAt || null },
        { $set: { status: 'aktif', expiredAt: sampai, harga } }, { new: true, session: sesi });
      if (!berubah) return;
      await Cabang.updateOne({ _id: sub.cabang._id }, { $set: { isActive: true } }, { session: sesi });
      await PembayaranLangganan.create([{
        subscription: sub._id, cabang: sub.cabang._id, owner: sub.owner?._id, namaCabang: sub.cabang.nama, namaOwner: sub.owner?.name || '',
        bulan, jumlah, berlakuSampai: sampai, oleh: req.user._id,
      }], { session: sesi });
    });
  } finally { await sesi.endSession(); }
  if (!berubah) return tolak(res, 'Langganan baru saja berubah. Muat ulang lalu coba lagi.', 409);
  await catatAktivitas(req.user, `Pembayaran ${sub.cabang.nama} dikonfirmasi, ${bulan} bulan, ${rupiah(jumlah)}`);
  res.json({ success: true, message: `${sub.cabang.nama} aktif sampai ${tanggal(sampai)}`, data: berubah });
});

exports.jadikanGratis = aman(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return tolak(res, 'Langganan tidak ditemukan', 404);
  const sub = await Subscription.findByIdAndUpdate(req.params.id, { $set: { status: 'gratis', expiredAt: null } }, { new: true }).populate('cabang', 'nama');
  if (!sub) return tolak(res, 'Langganan tidak ditemukan', 404);
  if (sub.cabang) await Cabang.updateOne({ _id: sub.cabang._id }, { $set: { isActive: true } });
  await catatAktivitas(req.user, `${sub.cabang?.nama || 'Toko'} dijadikan gratis`);
  res.json({ success: true, message: `${sub.cabang?.nama || 'Toko'} sekarang gratis` });
});

exports.ambilHarga = aman(async (req, res) => {
  const { hargaPerBulan, hargaPertama, hargaTambahan, durasi } = await PengaturanPlatform.ambil();
  res.json({ success: true, data: { hargaPerBulan, hargaPertama, hargaTambahan, durasi } });
});

exports.simpanHarga = aman(async (req, res) => {
  const lama = await PengaturanPlatform.ambil();
  const [hargaPerBulan, hargaPertama, hargaTambahan] = ['hargaPerBulan', 'hargaPertama', 'hargaTambahan'].map(k => Number(req.body[k] ?? lama[k]));
  if (![hargaPerBulan, hargaPertama, hargaTambahan].every(h => Number.isInteger(h) && h >= 1000 && h <= 10000000)) return tolak(res, 'Harga per bulan minimal Rp 1.000');
  const durasi = [...new Set((Array.isArray(req.body.durasi) ? req.body.durasi : []).map(Number))].sort((a, b) => a - b);
  if (!durasi.length || durasi.length > 6 || !durasi.every(n => Number.isInteger(n) && n >= 1 && n <= 24)) return tolak(res, 'Isi 1 sampai 6 pilihan lama langganan, masing-masing 1 sampai 24 bulan');
  await PengaturanPlatform.updateOne({ _id: 'platform' }, { $set: { hargaPerBulan, hargaPertama, hargaTambahan, durasi } }, { upsert: true });
  await catatAktivitas(req.user, `Harga langganan diubah: cabang pertama ${rupiah(hargaPertama)}, cabang tambahan ${rupiah(hargaTambahan)}, toko lama ${rupiah(hargaPerBulan)} per bulan`);
  res.json({ success: true, data: { hargaPerBulan, hargaPertama, hargaTambahan, durasi } });
});

exports.kapasitas = aman(async (req, res) => { res.json({ success: true, data: await ukur() }); });

exports.aktivitas = aman(async (req, res) => {
  res.json({ success: true, data: await AktivitasSuperadmin.find().sort({ createdAt: -1 }).limit(30).select('teks namaOleh createdAt').lean() });
});
