const Cabang = require('../models/Cabang');
const KategoriProduk = require('../models/KategoriProduk');

const BAWAAN = ['pulsa', 'kartu_perdana', 'voucher_data', 'aksesoris', 'paket_data', 'token_listrik', 'ewallet', 'game', 'parfum', 'sparepart', 'lainnya'];
const kunciKategori = (n) => String(n ?? '').trim().replace(/[\s_]+/g, ' ').toLowerCase();

// Nama yang sudah punya arti di aplikasi. "tarik_tunai" ikut menentukan hitungan laba.
const TERPAKAI = new Set([...BAWAAN.map(kunciKategori),
  'tarik tunai', 'transfer', 'jasa', 'jasa pasang', 'jasa transfer', 'jasa lainnya', 'servis', 'service', 'e-wallet', 'semua', 'semua kategori']);

async function idOwner(user) {
  if (user.role === 'owner') return user._id;
  if (!user.cabang) return null;
  return (await Cabang.findById(user.cabang._id || user.cabang).select('owner').lean())?.owner || null;
}

// Kategori yang boleh disimpan, atau null. Buatan owner hanya untuk produk fisik.
async function kategoriSah(user, kategori, tipe) {
  if (typeof kategori !== 'string') return null;
  if (BAWAAN.includes(kategori)) return kategori;
  if (tipe !== 'fisik') return null;
  const owner = await idOwner(user);
  if (!owner) return null;
  return (await KategoriProduk.findOne({ owner, kunci: kunciKategori(kategori) }).lean())?.nama || null;
}

module.exports = { BAWAAN, TERPAKAI, kunciKategori, idOwner, kategoriSah };
