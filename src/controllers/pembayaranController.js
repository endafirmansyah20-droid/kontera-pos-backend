const PembayaranQris = require('../models/PembayaranQris');
const ipaymu = require('../utils/ipaymu');
const { PILIHAN_BULAN } = require('../utils/tagihan');
const { ambilQris, periksa, perluDitanya } = require('../utils/qrisLangganan');

const tolak = (res, message, kode = 400) => res.status(kode).json({ success: false, message });
const untukOwner = (q) => ({
  orderId: q.orderId, status: q.status, jumlah: q.jumlah, bulan: q.bulan, rincian: q.rincian,
  halaman: q.status === 'menunggu' ? q.halaman : '', kedaluwarsa: q.kedaluwarsa, sisaDetik: Math.max(0, Math.round((q.kedaluwarsa - Date.now()) / 1000)) || 0,
  dibayarPada: q.dibayarPada || null, berlakuSampai: q.berlakuSampai || null,
});

exports.buat = async (req, res) => {
  if (!ipaymu.siapUntuk(req.user)) return tolak(res, 'QRIS belum tersedia. Silakan bayar lewat transfer bank.', 404);
  const { bulan } = req.body || {};
  if (bulan !== undefined && bulan !== 0 && !PILIHAN_BULAN.includes(bulan)) return tolak(res, 'Pilihan lama bayar tidak tersedia');
  try {
    const q = await ambilQris(req.user, bulan);
    if (!q) return tolak(res, 'Tidak ada tagihan yang perlu dibayar');
    res.json({ success: true, data: untukOwner(q) });
  } catch (err) {
    console.error('[qris] gagal dibuat:', err.message);
    tolak(res, 'Halaman bayar QRIS sedang tidak bisa dibuat. Coba lagi sebentar, atau bayar lewat transfer bank.', 503);
  }
};

exports.lihat = async (req, res) => {
  try {
    let q = await PembayaranQris.findOne({ orderId: String(req.params.orderId), owner: req.user._id }).lean();
    if (!q) return tolak(res, 'Pembayaran tidak ditemukan', 404);
    if (perluDitanya(q)) {
      try { q = await periksa(q); } catch (err) { console.error('[qris] status:', err.message); }
    }
    res.json({ success: true, data: untukOwner(q) });
  } catch (err) { console.error('[qris]', err.message); tolak(res, 'Terjadi gangguan di server', 500); }
};

// Dipanggil iPaymu tanpa login. Isinya hanya dianggap pemberitahuan: lunas atau tidaknya selalu
// ditanyakan ulang ke iPaymu, jadi kabar palsu tidak bisa memperpanjang langganan.
exports.kabarIpaymu = async (req, res) => {
  const { reference_id: orderId, trx_id: trxId, status_code: kode } = req.body || {};
  try {
    const q = typeof orderId === 'string' && await PembayaranQris.findOne({ orderId }).lean();
    if (q && /^\d{1,20}$/.test(String(trxId))) {
      const k = await periksa(q, String(trxId));
      if (Number(kode) === 1 && !k.dibayarPada) return tolak(res, 'Belum lunas di iPaymu, coba kirim lagi', 500);
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[qris] kabar gagal diproses:', err.message);
    tolak(res, 'Coba kirim lagi', 500); // iPaymu akan mengulang
  }
};
