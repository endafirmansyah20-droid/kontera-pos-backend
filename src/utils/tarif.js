// Harga langganan per cabang. Langganan yang dibuat sejak harga baru punya `jenis`:
// 'pertama' (toko pertama, gratis dulu MASA_COBA hari) atau 'tambahan'.
// Langganan lama tidak punya `jenis` dan tetap memakai hargaPerBulan.
const MASA_COBA = 30; // hari

const hargaUntuk = (sub, tarif) => (
  sub?.jenis === 'pertama' ? tarif.hargaPertama : sub?.jenis === 'tambahan' ? tarif.hargaTambahan : tarif.hargaPerBulan
);
const masaCoba = (sub) => sub?.status === 'gratis' && !!sub.jenis && !!sub.expiredAt;

module.exports = { MASA_COBA, hargaUntuk, masaCoba };
