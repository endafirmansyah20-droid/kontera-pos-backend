// Rincian penjualan satu periode per jenis (fisik, digital, jasa), lalu per kategori dan per operator.
// Operator dibaca dari kolom operator di data produk; kalau kosong, dari nama barang atau kategorinya.
const Transaction = require('../models/Transaction');
const Product = require('../models/Product');

// [nama, pola, rancu]. rancu: kata yang juga dipakai di luar operator (ukuran XL, nama Tri),
// jadi tidak dicari di kategori yang jelas bukan kartu, pulsa, atau kuota.
const OPERATOR = [
  ['by.U',      /\bby\.?\s?u\b/i],
  ['Telkomsel', /telkomsel|\bt-?sel\b|simpati/i],
  ['Indosat',   /indosat|\bisat\b|\bim3\b|ooredoo/i],
  ['Smartfren', /smart\s?fren/i],
  ['Axis',      /\baxis/i],
  ['Tri',       /\btri\b|\bthree\b/i, true],
  ['XL',        /\bxl\b/i, true],
];
const BUKAN_OPERATOR = new Set(['aksesoris', 'parfum', 'sparepart', 'token_listrik', 'ewallet', 'game',
  'transfer', 'tarik_tunai', 'tagihan']);

// Garis bawah dijadikan spasi karena \b menganggapnya bagian dari kata ("VOUCHER_XL").
const cari = (teks, rancuBoleh) => {
  const t = String(teks || '').replace(/_/g, ' ');
  return OPERATOR.find(([, pola, rancu]) => (rancuBoleh || !rancu) && pola.test(t))?.[0] || null;
};
function bacaOperator({ provider, nama, kategori }) {
  const boleh = !BUKAN_OPERATOR.has(kategori);
  return cari(provider, true) || cari(nama, boleh) || cari(kategori, boleh);
}

const tambah = (peta, kunci, b) => {
  const x = peta.get(kunci) || { nama: kunci, omset: 0, laba: 0, qty: 0 };
  x.omset += b.omset; x.laba += b.laba; x.qty += b.qty;
  peta.set(kunci, x);
};
const urut = (peta) => [...peta.values()].sort((a, b) => b.omset - a.omset);

// Nama jasa diketik bebas di kasir; yang kecil-kecil digabung supaya daftarnya tidak panjang.
const MAKS_LAYANAN = 15;
const ringkas = (baris) => {
  if (baris.length <= MAKS_LAYANAN) return baris;
  const sisa = baris.slice(MAKS_LAYANAN - 1);
  const jumlah = (k) => sisa.reduce((t, b) => t + b[k], 0);
  return [...baris.slice(0, MAKS_LAYANAN - 1),
    { nama: `${sisa.length} jasa lainnya`, omset: jumlah('omset'), laba: jumlah('laba'), qty: jumlah('qty') }];
};

// txMatch sama dengan laporannya, jadi jumlah semua jenis = omset sebelum potongan harga.
async function rincianPenjualan(txMatch) {
  const baris = await Transaction.aggregate([
    { $match: txMatch },
    { $unwind: '$items' },
    { $group: {
      _id: { jenis: '$items.type', kategori: '$items.category', nama: '$items.productName', produk: '$items.product' },
      omset: { $sum: '$items.subtotal' },
      laba:  { $sum: '$items.profit' },
      qty:   { $sum: '$items.quantity' },
    }},
  ]);
  const produk = await Product.find({ _id: { $in: baris.map(b => b._id.produk).filter(Boolean) }, provider: { $nin: [null, ''] } })
    .select('provider').lean();
  const provider = new Map(produk.map(p => [String(p._id), p.provider]));

  const jenis = new Map();
  for (const b of baris) {
    const { jenis: j = 'lainnya', kategori = 'lainnya', nama, produk: id } = b._id;
    if (!jenis.has(j)) jenis.set(j, { jenis: j, omset: 0, laba: 0, qty: 0, kategori: new Map(), operator: new Map(), layanan: new Map() });
    const x = jenis.get(j);
    x.omset += b.omset; x.laba += b.laba; x.qty += b.qty;
    tambah(x.kategori, kategori || 'lainnya', b);
    // Jasa hampir selalu satu kategori, jadi dirinci per nama jasanya (tanpa keterangan di belakang " - ").
    if (j === 'jasa') tambah(x.layanan, String(nama || 'Jasa').split(' - ')[0].trim().replace(/\s+/g, ' ').replace(/^./, h => h.toUpperCase()), b);
    else tambah(x.operator, bacaOperator({ provider: provider.get(String(id)), nama, kategori }), b);
  }
  // nama null = barang yang bukan milik operator mana pun, selalu di urutan terakhir.
  return [...jenis.values()].map(x => ({
    ...x,
    kategori: urut(x.kategori),
    layanan: ringkas(urut(x.layanan)),
    operator: urut(x.operator).sort((a, b) => (a.nama === null) - (b.nama === null)),
  }));
}

module.exports = { rincianPenjualan, bacaOperator };
