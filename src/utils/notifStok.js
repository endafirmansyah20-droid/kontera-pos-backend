const Cabang         = require('../models/Cabang');
const Product        = require('../models/Product');
const User           = require('../models/User');
const PantauStok     = require('../models/PantauStok');
const PerangkatNotif = require('../models/PerangkatNotif');
const RiwayatNotifStok = require('../models/RiwayatNotifStok');
const { LOKASI_KUNCI, bacaKunci, buatPengirim } = require('./kirimNotif');
const { batasMin } = require('./sejakMenipis');

const JEDA_MS = 5 * 60 * 1000;
const MAKS_NAMA = 5;

// keadaan: 'habis' | 'menipis'
function susunPesan(cabang, nama, keadaan) {
  const lain = nama.length - MAKS_NAMA;
  return {
    judul: nama.length === 1 ? `Stok ${keadaan} · ${cabang.nama}` : `${nama.length} barang ${keadaan} · ${cabang.nama}`,
    isi: nama.slice(0, MAKS_NAMA).join(', ') + (lain > 0 ? `, dan ${lain} lainnya` : ''),
    // `jenis` sama untuk keduanya: APK 1.2 memakainya untuk membuka halaman Stok saat diketuk.
    data: { jenis: 'stok_habis', cabang: String(cabang._id) },
  };
}

// true = selesai (terkirim, atau memang tidak ada HP yang bisa dikirimi).
// false = gangguan sementara, dicoba lagi di pemeriksaan berikutnya.
async function kirimKeOwner(cabang, produk, keadaan, kirim) {
  const nama  = produk.map(p => (keadaan === 'habis' ? p.name : `${p.name} (sisa ${p.stock})`));
  const pesan = susunPesan(cabang, nama, keadaan);
  const owner = await User.findOne({ _id: cabang.owner, role: 'owner', isActive: true }).select('_id').lean();
  if (!owner) return true;
  const perangkat = await PerangkatNotif.find({ user: owner._id }).select('token').lean();
  const hasil = await Promise.all(perangkat.map(async p => {
    const h = await kirim(p.token, pesan);
    if (h === 'token_mati') await PerangkatNotif.deleteOne({ _id: p._id });
    return h;
  }));
  if (hasil.includes('terkirim')) {
    // Gagal mencatat tidak boleh membuat notifikasi yang sama dikirim ulang.
    await RiwayatNotifStok.create({ owner: owner._id, cabang: cabang._id, keadaan, produk: produk.map(p => ({ _id: p._id, nama: p.name, sisa: p.stock })) })
      .catch(err => console.error('[notif-stok] gagal mencatat riwayat:', err.message));
    return true;
  }
  return !hasil.includes('coba_lagi');
}

async function periksaCabang(cabang, kirim) {
  const [produk, lama] = await Promise.all([
    Product.find({ cabang: cabang._id, type: 'fisik', isActive: true }).select('name stock minStock').lean(),
    PantauStok.findOne({ cabang: cabang._id }).lean(),
  ]);
  const dulu = new Set((lama?.berstok || []).map(String));
  // Produk baru yang belum pernah diisi (misalnya hasil impor) tidak ada di `dulu`,
  // jadi tidak dianggap baru habis. Pemeriksaan pertama hanya mencatat.
  const baruHabis = produk.filter(p => p.stock <= 0 && dulu.has(String(p._id)));
  const berstok   = produk.filter(p => p.stock > 0).map(p => String(p._id));

  // Yang langsung habis cukup dikabari sebagai habis, tidak dua kali.
  const duluAman    = new Set((lama?.aman || []).map(String));
  const baruMenipis = produk.filter(p => p.stock > 0 && p.stock <= batasMin(p) && duluAman.has(String(p._id)));
  const aman        = produk.filter(p => p.stock > 0 && p.stock > batasMin(p)).map(p => String(p._id));

  if (baruHabis.length && !(await kirimKeOwner(cabang, baruHabis, 'habis', kirim))) {
    berstok.push(...baruHabis.map(p => String(p._id)));
  }
  if (baruMenipis.length && !(await kirimKeOwner(cabang, baruMenipis, 'menipis', kirim))) {
    aman.push(...baruMenipis.map(p => String(p._id)));
  }
  const beda = (baru, set) => baru.length !== set.size || baru.some(id => !set.has(id));
  if (!lama?.aman || beda(berstok, dulu) || beda(aman, duluAman)) {
    await PantauStok.updateOne({ cabang: cabang._id }, { $set: { berstok, aman } }, { upsert: true });
  }
  return baruHabis.length + baruMenipis.length;
}

async function periksaStokHabis(kirim) {
  const cabangs = await Cabang.find({ isActive: true, owner: { $ne: null } }).select('nama owner').lean();
  for (const c of cabangs) {
    try { await periksaCabang(c, kirim); }
    catch (err) { console.error(`[notif-stok] gagal cabang ${c.nama}:`, err.message); }
  }
}

// Hanya berjalan di server yang punya kunci Firebase, jadi backend lokal tidak ikut mengirim.
function mulaiPenjadwalNotifStok() {
  let kunci;
  try { kunci = bacaKunci(); }
  catch (err) { return console.error('[notif-stok] tidak aktif:', err.message); }
  if (!kunci) return console.log(`[notif-stok] tidak aktif: ${LOKASI_KUNCI} belum ada`);

  const kirim = buatPengirim(kunci);
  let sedangJalan = false;
  const cek = async () => {
    if (sedangJalan) return;
    sedangJalan = true;
    try { await periksaStokHabis(kirim); }
    catch (err) { console.error('[notif-stok] gagal:', err.message); }
    finally { sedangJalan = false; }
  };
  setInterval(cek, JEDA_MS);
  cek();
  console.log('[notif-stok] aktif, stok diperiksa tiap 5 menit');
}

module.exports = { periksaStokHabis, mulaiPenjadwalNotifStok };
