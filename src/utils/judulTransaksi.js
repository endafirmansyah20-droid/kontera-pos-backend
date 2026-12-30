// 500000 -> 500rb, 1500000 -> 1,5jt, 502500 -> 502.500
function singkatRupiah(n) {
  if (n >= 1e6 && n % 1e5 === 0) return `${String(n / 1e6).replace('.', ',')}jt`;
  if (n >= 1000 && n % 1000 === 0) return `${(n / 1000).toLocaleString('id-ID')}rb`;
  return n.toLocaleString('id-ID');
}

function namaItem(item) {
  const nominal = item.modalAmount > 0 ? ` ${singkatRupiah(item.modalAmount)}` : '';
  if (item.category === 'tarik_tunai' && nominal) return `Tarik Tunai${nominal}`;
  if (item.category === 'transfer') {
    // Nama dari kasir "Transfer - keterangan". Tanpa keterangan, pakai sumber dananya.
    const ket = String(item.productName || '').replace(/^Transfer\s*-?\s*/i, '').trim() || item.sumberDanaLabel || '';
    return `Transfer${ket && ` ${ket}`}${nominal}`;
  }
  const nama = String(item.productName || '').replace(' - ', ' ');
  return `${nama}${item.quantity > 1 ? ` x${item.quantity}` : ''}`;
}

// Isi transaksi dalam satu baris pendek untuk Aktivitas Terbaru: barang pertama dan jumlah sisanya.
// Nomor tujuan pelanggan sengaja tidak ikut.
function judulTransaksi(items) {
  if (!items?.length) return '';
  return `${namaItem(items[0])}${items.length > 1 ? ` +${items.length - 1}` : ''}`;
}

module.exports = { judulTransaksi, singkatRupiah };
