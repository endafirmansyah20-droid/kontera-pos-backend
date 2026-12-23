// Menyamakan batch stok (FIFO) dengan pembelian yang diedit, supaya modal &
// jumlah yang dikoreksi dipakai oleh hitungan laba dan peringatan harga rugi.

const SEHARI = 24 * 60 * 60 * 1000;
const SEMENIT = 60 * 1000;

// Cari batch milik pembelian ini. Batch baru punya field `pembelian`; batch lama
// belum, jadi dicocokkan dari jumlah + tanggal masuk (+ modal kalau sama).
function cariBatch(product, pembelianId, tanggal, item) {
  const aktif = (product.stockBatches || []).filter(b => b.remainingQty > 0);
  const milik = aktif.find(b => b.pembelian && String(b.pembelian) === String(pembelianId));
  if (milik) return milik;

  const kandidat = aktif
    .filter(b => !b.pembelian && b.quantity === item.jumlah)
    .map(b => ({ b, jarak: Math.abs(new Date(b.receivedDate) - new Date(tanggal)) }))
    .sort((x, y) => x.jarak - y.jarak);
  const cocok = kandidat.find(k => k.b.purchasePrice === item.hargaModalBaru && k.jarak <= SEHARI)
    // Pernah diedit sebelum perbaikan ini: modal di batch masih angka lama
    || kandidat.find(k => k.jarak <= SEMENIT);
  return cocok ? cocok.b : null;
}

// itemBaru null = item dihapus dari pembelian. Tidak mengubah product.stock.
// Return true kalau batch pembelian ini masih ada (modalnya ikut diperbarui).
exports.sesuaikanBatch = (product, { pembelianId, tanggal, itemLama, itemBaru }) => {
  if (!product.stockBatches) product.stockBatches = [];
  const batch = cariBatch(product, pembelianId, tanggal, itemLama);
  const selisih = (itemBaru ? itemBaru.jumlah : 0) - itemLama.jumlah;

  if (batch && itemBaru) {
    batch.purchasePrice = itemBaru.hargaModalBaru;
    batch.quantity = itemBaru.jumlah;
    batch.pembelian = pembelianId;
    // undefined = aplikasi lama yang belum mengirim tanggal: biarkan apa adanya.
    // Dikosongkan hanya bila tadinya terisi di pembelian ini.
    if (itemBaru.expiryDate || (itemBaru.expiryDate === null && itemLama.expiryDate)) {
      batch.expiryDate = itemBaru.expiryDate;
    }
  }

  if (selisih > 0) {
    if (batch) {
      batch.remainingQty += selisih;
    } else if (product.stockBatches.length > 0 || !(product.stock > 0)) {
      // Batch aslinya sudah habis terjual → tambahan masuk sebagai batch baru.
      // (Produk lama yang berstok tapi tanpa batch dibiarkan: ditangani saat jual.)
      product.stockBatches.push({
        quantity: selisih, remainingQty: selisih,
        purchasePrice: itemBaru.hargaModalBaru, receivedDate: tanggal, pembelian: pembelianId,
        expiryDate: (itemBaru.expiryDate === undefined ? itemLama.expiryDate : itemBaru.expiryDate) || null,
      });
    }
  } else if (selisih < 0) {
    // Kurangi dari batch pembelian ini dulu, sisanya dari batch terbaru
    let kurang = -selisih;
    const urutan = [...product.stockBatches].reverse().filter(b => b !== batch);
    if (batch) urutan.unshift(batch);
    for (const b of urutan) {
      const ambil = Math.min(b.remainingQty, kurang);
      b.remainingQty -= ambil;
      kurang -= ambil;
      if (kurang <= 0) break;
    }
    product.stockBatches = product.stockBatches.filter(b => b.remainingQty > 0);
  }

  product.markModified('stockBatches');
  return !!batch;
};
