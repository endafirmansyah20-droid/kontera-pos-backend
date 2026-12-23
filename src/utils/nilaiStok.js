// Nilai modal stok satu produk fisik. Satu rumus untuk Laporan admin
// (Ringkasan Modal + ekspornya), Total Aset di Dashboard Owner, dan Modal Harian.
//
// - Jumlah unit: `product.stock` (angka yang dipakai kasir).
// - Harga: dari batch pembelian. Kasir menghabiskan batch TERLAMA dulu
//   (deductStockFIFO), jadi sisa stok dihargai mulai dari batch TERBARU ke belakang.
// - Kalau sisa batch lebih sedikit dari stok (batch tidak tercatat), kekurangannya
//   memakai `product.purchasePrice`. Kalau sisa batch lebih banyak dari stok
//   (catatan batch tidak ikut berkurang), kelebihannya tidak dihitung.
//
// `product` cukup berisi stock, purchasePrice, stockBatches.
function nilaiStokProduk(product) {
  let perlu = Math.max(product.stock || 0, 0);
  if (!perlu) return 0;
  const batches = (product.stockBatches || [])
    .filter(b => (b.remainingQty || 0) > 0)
    .sort((a, b) => new Date(b.receivedDate || 0) - new Date(a.receivedDate || 0));
  let nilai = 0;
  for (const b of batches) {
    if (!perlu) break;
    const ambil = Math.min(b.remainingQty, perlu);
    nilai += ambil * (b.purchasePrice || 0);
    perlu -= ambil;
  }
  nilai += perlu * (product.purchasePrice || 0);
  return nilai;
}

const FIELD_NILAI_STOK = 'stock purchasePrice stockBatches.remainingQty stockBatches.purchasePrice stockBatches.receivedDate';

module.exports = { nilaiStokProduk, FIELD_NILAI_STOK };
