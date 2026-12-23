const Cabang         = require('../models/Cabang');
const Product        = require('../models/Product');
const User           = require('../models/User');
const PantauStok     = require('../models/PantauStok');
const PerangkatNotif = require('../models/PerangkatNotif');
const { LOKASI_KUNCI, bacaKunci, buatPengirim } = require('./kirimNotif');

const JEDA_MS = 5 * 60 * 1000;
const MAKS_NAMA = 5;

function susunPesan(cabang, nama) {
  const lain = nama.length - MAKS_NAMA;
  return {
    judul: nama.length === 1 ? `Stok habis · ${cabang.nama}` : `${nama.length} barang habis · ${cabang.nama}`,
    isi: nama.slice(0, MAKS_NAMA).join(', ') + (lain > 0 ? `, dan ${lain} lainnya` : ''),
    data: { jenis: 'stok_habis', cabang: String(cabang._id) },
  };
}

// true = selesai (terkirim, atau memang tidak ada HP yang bisa dikirimi).
// false = gangguan sementara, dicoba lagi di pemeriksaan berikutnya.
async function kirimKeOwner(ownerId, pesan, kirim) {
  const owner = await User.findOne({ _id: ownerId, role: 'owner', isActive: true }).select('_id').lean();
  if (!owner) return true;
  const perangkat = await PerangkatNotif.find({ user: owner._id }).select('token').lean();
  const hasil = await Promise.all(perangkat.map(async p => {
    const h = await kirim(p.token, pesan);
    if (h === 'token_mati') await PerangkatNotif.deleteOne({ _id: p._id });
    return h;
  }));
  return hasil.includes('terkirim') || !hasil.includes('coba_lagi');
}

async function periksaCabang(cabang, kirim) {
  const [produk, lama] = await Promise.all([
    Product.find({ cabang: cabang._id, type: 'fisik', isActive: true }).select('name stock').lean(),
    PantauStok.findOne({ cabang: cabang._id }).lean(),
  ]);
  const dulu = new Set((lama?.berstok || []).map(String));
  // Produk baru yang belum pernah diisi (misalnya hasil impor) tidak ada di `dulu`,
  // jadi tidak dianggap baru habis. Pemeriksaan pertama hanya mencatat.
  const baruHabis = produk.filter(p => p.stock <= 0 && dulu.has(String(p._id)));
  const berstok   = produk.filter(p => p.stock > 0).map(p => String(p._id));

  if (baruHabis.length && !(await kirimKeOwner(cabang.owner, susunPesan(cabang, baruHabis.map(p => p.name)), kirim))) {
    berstok.push(...baruHabis.map(p => String(p._id)));
  }
  const berubah = !lama || berstok.length !== dulu.size || berstok.some(id => !dulu.has(id));
  if (berubah) await PantauStok.updateOne({ cabang: cabang._id }, { $set: { berstok } }, { upsert: true });
  return baruHabis.length;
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
