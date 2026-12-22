// Cek apakah modal stok yang masih ada lebih tinggi dari harga ecer / grosir.
// Pakai modal batch TERTINGGI yang masih tersisa, supaya owner sudah tahu
// sebelum batch mahal itu mulai terjual (stok keluar secara FIFO).
// Return null kalau aman, atau { modal, tanggal, rugiEcer, rugiGrosir }.
exports.cekHargaRugi = (p) => {
  if (!p || p.type !== 'fisik' || !(p.stock > 0)) return null;

  let modal = 0;
  let tanggal = null;
  const batches = (p.stockBatches || []).filter(b => b.remainingQty > 0);
  if (batches.length) {
    for (const b of batches) {
      if ((b.purchasePrice || 0) > modal) { modal = b.purchasePrice; tanggal = b.receivedDate || null; }
    }
  } else {
    modal = p.purchasePrice || 0;
  }

  const ecer   = p.sellPrice   || 0;
  const grosir = p.hargaGrosir || 0; // 0 = tidak punya harga grosir
  const rugiEcer   = ecer   > 0 && modal > ecer   ? modal - ecer   : 0;
  const rugiGrosir = grosir > 0 && modal > grosir ? modal - grosir : 0;
  if (!rugiEcer && !rugiGrosir) return null;
  return { modal, tanggal, rugiEcer, rugiGrosir };
};
