const User           = require('../models/User');
const PerangkatNotif = require('../models/PerangkatNotif');
const TransferCabang = require('../models/TransferCabang');
const { ambilPengirim } = require('./kirimNotif');

const rapi = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');

// Mencari barang yang sama di cabang tujuan: kode dan nama sama, lalu nama sama, lalu kode sama.
// Kode sama tetapi namanya lain tetap dianggap sama; layar menampilkan kedua namanya supaya bisa diperiksa.
function buatPencocok(produkTujuan) {
  const kode = new Map(), nama = new Map();
  for (const p of produkTujuan) {
    kode.set(rapi(p.code), p);
    if (p.type !== 'fisik' || p.isActive === false) continue;
    const n = rapi(p.name);
    nama.set(n, nama.has(n) ? null : p); // nama kembar tidak bisa dipakai untuk mencocokkan
  }
  return (p) => {
    const samaKode = kode.get(rapi(p.code));
    if (samaKode && rapi(samaKode.name) === rapi(p.name)) return samaKode;
    return nama.get(rapi(p.name)) || samaKode || null;
  };
}

const nilaiBatch = (batch) => batch.reduce((t, b) => t + b.jumlah * (b.modal || 0), 0);

// Membagi potongan batch: `jumlah` pertama yang sampai, sisanya yang kurang.
function bagiBatch(batch, jumlah) {
  const sampai = [], sisa = [];
  let perlu = jumlah;
  for (const b of batch) {
    const isi = { modal: b.modal, masuk: b.masuk, expiryDate: b.expiryDate };
    const ambil = Math.min(b.jumlah, perlu);
    if (ambil > 0) sampai.push({ ...isi, jumlah: ambil });
    if (b.jumlah > ambil) sisa.push({ ...isi, jumlah: b.jumlah - ambil });
    perlu -= ambil;
  }
  return { sampai, sisa };
}

// Modal barang yang sudah keluar dari cabang asal tetapi belum diterima atau belum diputuskan.
// Tetap dihitung milik cabang asal, supaya Total Aset tidak seolah hilang selama di perjalanan.
async function nilaiDiPerjalanan(cabangId) {
  const daftar = await TransferCabang.find({
    dari: cabangId, jenis: 'barang', $or: [{ status: 'dikirim' }, { status: 'kurang', putusan: null }],
  }).select('items.batch items.diterima').lean();
  return daftar.reduce((t, tr) => t + tr.items.reduce((s, i) => s + nilaiBatch(bagiBatch(i.batch, i.diterima || 0).sisa), 0), 0);
}

// Muncul di jendela HP. Hanya jalan di server yang punya kunci Firebase; gagal kirim tidak menggagalkan transfer.
async function kabariHP(saringUser, pesan) {
  try {
    const kirim = ambilPengirim();
    if (!kirim) return;
    const users = await User.find({ ...saringUser, isActive: true }).distinct('_id');
    const perangkat = await PerangkatNotif.find({ user: { $in: users } }).select('token').lean();
    await Promise.all(perangkat.map(async hp => {
      if (await kirim(hp.token, { kanal: 'pengumuman', ...pesan }) === 'token_mati') await PerangkatNotif.deleteOne({ _id: hp._id });
    }));
  } catch (err) { console.error('[transfer-cabang] gagal mengabari HP:', err.message); }
}

module.exports = { rapi, buatPencocok, nilaiBatch, bagiBatch, nilaiDiPerjalanan, kabariHP };
