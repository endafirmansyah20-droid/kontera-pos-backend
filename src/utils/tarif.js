// Jenis langganan per cabang; hitungan tagihannya ada di utils/tagihan.js. Langganan yang dibuat sejak harga baru punya `jenis`:
// 'pertama' (toko pertama, gratis dulu MASA_COBA hari) atau 'tambahan'.
// Langganan lama tidak punya `jenis` dan tetap memakai hargaPerBulan.
const MASA_COBA = 30; // hari

const masaCoba = (sub) => sub?.status === 'gratis' && !!sub.jenis && !!sub.expiredAt;

module.exports = { MASA_COBA, masaCoba };
