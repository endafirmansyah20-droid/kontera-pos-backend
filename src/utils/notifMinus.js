const Cabang      = require('../models/Cabang');
const Transaction = require('../models/Transaction');
const { kabariHP } = require('./transferCabang');

const MAKS_BARANG = 5;
const rp  = (n) => 'Rp ' + Math.round(Number(n || 0)).toLocaleString('id-ID');
const jam = (d) => new Date(d).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

// Aturannya sama dengan peringatan "Transaksi Profit Minus" milik admin: laba satu transaksi penuh
// (sesudah potongan harga), bukan per barang.
function susunPesan(t, namaCabang) {
  const banyak = t.items.length > 1;
  const barang = t.items.slice(0, MAKS_BARANG).map(i => {
    const minus = banyak && Math.round(i.profit || 0) < 0 ? ` (minus ${rp(-i.profit)})` : '';
    return `${i.productName}${i.quantity > 1 ? ` x${i.quantity}` : ''}${minus}`;
  }).join(', ') + (t.items.length > MAKS_BARANG ? `, dan ${t.items.length - MAKS_BARANG} lainnya` : '');
  // Transaksi yang tadinya untung lalu diedit: jamnya beda dengan jam jualnya.
  const diedit = t.minusSejak - t.transactionDate > 1000;
  return {
    judul: `Transaksi minus ${rp(-t.totalProfit)} · ${namaCabang}`,
    isi: `${barang}. Dilayani ${t.cashierName || '-'} jam ${jam(t.transactionDate)}, total jual ${rp(t.total)}.`
      + (t.discount > 0 ? ` Ada potongan ${rp(t.discount)}.` : '')
      + (diedit ? ` Jadi minus setelah diedit jam ${jam(t.minusSejak)}.` : ''),
  };
}

const KOLOM = 'invoiceNumber items.productName items.quantity items.profit total totalProfit discount transactionDate minusSejak cashier cashierName cabang';

// Yang dilayani Owner sendiri tidak perlu dikabarkan kembali kepadanya.
// Transaksi yang dibatalkan atau sudah tidak minus lagi otomatis tidak ikut.
const ambilMinus = (ownerId, cabangIds, sejak) => Transaction.find({
  cabang: { $in: cabangIds }, minusSejak: { $gte: sejak }, isVoid: false, cashier: { $ne: ownerId },
}).select(KOLOM).sort({ minusSejak: -1 }).limit(100).lean();

// Ke HP Owner cabang itu. Dipanggil TANPA await sesudah transaksinya tersimpan: tidak pernah melempar
// error, dan kasir tidak menunggu.
async function kabariMinus(saring, pelaku) {
  try {
    const t = await Transaction.findOne({ minusSejak: { $ne: null }, ...saring, isVoid: false }).select(KOLOM).lean();
    if (!t?.cabang) return;
    const cabang = await Cabang.findOne({ _id: t.cabang, isActive: true }).select('nama owner').lean();
    if (!cabang?.owner || String(cabang.owner) === String(pelaku._id)) return;
    await kabariHP({ _id: cabang.owner, role: 'owner' }, {
      ...susunPesan(t, cabang.nama),
      // `jenis` pengumuman: APK 1.9 ke bawah memakainya untuk membuka halaman Notifikasi.
      // `transaksi` dipakai aplikasi yang lebih baru untuk langsung membuka transaksinya.
      data: { jenis: 'pengumuman', cabang: String(t.cabang), transaksi: String(t._id) },
    });
  } catch (err) { console.error('[notif-minus] gagal:', err.message); }
}

module.exports = { susunPesan, ambilMinus, kabariMinus };
