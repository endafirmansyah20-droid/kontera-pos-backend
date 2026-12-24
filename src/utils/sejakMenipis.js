const { StockLog } = require('../models');

// Kapan stok produk mulai menipis (turun sampai batas minimum), atau mulai habis kalau
// stoknya 0. Dihitung mundur dari stok sekarang memakai catatan keluar-masuk barang.
// Hasilnya disimpan di memori karena lonceng Owner memeriksa tiap menit; dihitung ulang
// hanya kalau stok atau batas minimumnya berubah.
const ingatan = new Map(); // idProduk → { kunci, sejak }

const batasMin = (p) => p.minStock ?? 5;

function hitungSejak(p, log) { // log: terbaru lebih dulu
  const batas = p.stock <= 0 ? 0 : batasMin(p);
  let stok = p.stock;
  for (const l of log) {
    stok += l.type === 'masuk' ? -l.quantity : l.quantity; // stok sebelum catatan ini
    if (stok > batas) return l.createdAt;
  }
  return p.createdAt; // sejak dibuat memang belum pernah di atas batas
}

// produk: daftar { _id, stock, minStock, createdAt } → Map idProduk → tanggal
async function sejakMenipis(produk) {
  const kunci = (p) => `${p.stock}|${batasMin(p)}`;
  const perlu = produk.filter(p => ingatan.get(String(p._id))?.kunci !== kunci(p));
  if (perlu.length) {
    const log = await StockLog.find({ product: { $in: perlu.map(p => p._id) } })
      .select('product type quantity createdAt').sort({ createdAt: -1, _id: -1 }).lean();
    const perProduk = new Map(perlu.map(p => [String(p._id), []]));
    for (const l of log) perProduk.get(String(l.product)).push(l);
    for (const p of perlu) {
      ingatan.set(String(p._id), { kunci: kunci(p), sejak: hitungSejak(p, perProduk.get(String(p._id))) });
    }
  }
  return new Map(produk.map(p => [String(p._id), ingatan.get(String(p._id)).sejak]));
}

module.exports = { sejakMenipis, hitungSejak, batasMin };
