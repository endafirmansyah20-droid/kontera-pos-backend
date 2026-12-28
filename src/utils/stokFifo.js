// Kurangi stok dari batch terlama. Dipakai penjualan dan transfer antar cabang.
// `terpakai` = potongan batch yang terambil, untuk pemindahan yang membawa modalnya.
function deductStockFIFO(product, qty) {
  // Fallback: jika batch kosong tapi stock ada (misal setelah import lama / void fix)
  // buat 1 batch dummy agar FIFO bisa jalan
  if ((!product.stockBatches || product.stockBatches.length === 0) && product.stock > 0) {
    product.stockBatches = [{
      quantity: product.stock,
      remainingQty: product.stock,
      purchasePrice: product.purchasePrice || 0,
      receivedDate: new Date(),
      notes: 'Batch otomatis (fallback)'
    }];
  }

  product.stockBatches.sort((a, b) => new Date(a.receivedDate) - new Date(b.receivedDate));

  let remaining = qty;
  let totalCost = 0;
  let totalQty  = 0;
  const terpakai = [];

  for (let i = 0; i < product.stockBatches.length && remaining > 0; i++) {
    const batch = product.stockBatches[i];
    if (batch.remainingQty <= 0) continue;
    const take = Math.min(batch.remainingQty, remaining);
    totalCost += take * batch.purchasePrice;
    totalQty  += take;
    batch.remainingQty -= take;
    remaining -= take;
    terpakai.push({ jumlah: take, modal: batch.purchasePrice, masuk: batch.receivedDate, expiryDate: batch.expiryDate || undefined });
  }

  if (remaining > 0) throw new Error(`Stok ${product.name} tidak mencukupi`);

  product.stockBatches = product.stockBatches.filter(b => b.remainingQty > 0);
  product.stock -= qty;

  return { avgCost: totalQty > 0 ? totalCost / totalQty : product.purchasePrice || 0, terpakai };
}

module.exports = { deductStockFIFO };
