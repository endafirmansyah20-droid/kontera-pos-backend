// Harga langganan = harga normal, dipotong promo yang sedang berjalan.
// Yang daftar saat promo memegang harga promonya (Subscription.kunci), lihat utils/tagihan.js.
const PROMO_AWAL = { nama: 'Promo peluncuran', persen: 50, mulai: '2026-12-29', sampai: '2027-03-31' };
// Langganan yang dibuat sebelum ada `kunci` semuanya mendaftar di harga ini.
const KUNCI_AWAL = { promo: PROMO_AWAL.nama, pertama: 35000, tambahan: 10000 };
const MAKS_PROMO = 20;

const hariWIB = (d = new Date()) => new Date(+new Date(d) + 7 * 3600000).toISOString().slice(0, 10);
const potong = (harga, persen) => Math.round((harga * (100 - persen)) / 10000) * 100; // dibulatkan ke Rp100

// mulai dan sampai ikut dihitung, memakai hari WIB.
const promoPada = (daftar, kini) => { const h = hariWIB(kini); return (daftar || []).find(p => p.mulai <= h && h <= p.sampai) || null; };

function hargaPada({ normalPertama, normalTambahan, promo }, kini = new Date()) {
  const p = promoPada(promo, kini);
  return {
    promoAktif: p,
    hargaPertama: p ? potong(normalPertama, p.persen) : normalPertama,
    hargaTambahan: p ? potong(normalTambahan, p.persen) : normalTambahan,
  };
}

// Disimpan di langganan saat daftar. Tanpa promo: tidak ada harga yang dikunci, ikut harga normal.
const kunciDari = (tarif) => (tarif.promoAktif
  ? { promo: tarif.promoAktif.nama, pertama: tarif.hargaPertama, tambahan: tarif.hargaTambahan }
  : { promo: '' });

const tanggalSah = (t) => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t;

// Mengembalikan { promo } yang sudah rapi, atau { salah: pesan }.
function periksaPromo(isi) {
  if (!Array.isArray(isi) || isi.length > MAKS_PROMO) return { salah: `Paling banyak ${MAKS_PROMO} promo` };
  const promo = [];
  for (const p of isi) {
    const nama = typeof p?.nama === 'string' ? p.nama.trim() : '';
    if (!nama || nama.length > 40) return { salah: 'Nama promo wajib diisi, paling panjang 40 huruf' };
    const persen = Number(p.persen);
    if (!Number.isInteger(persen) || persen < 1 || persen > 90) return { salah: 'Diskon harus 1 sampai 90 persen' };
    if (!tanggalSah(p.mulai) || !tanggalSah(p.sampai)) return { salah: 'Isi tanggal mulai dan tanggal selesai promo' };
    if (p.sampai < p.mulai) return { salah: 'Tanggal selesai promo harus sesudah tanggal mulai' };
    promo.push({ nama, persen, mulai: p.mulai, sampai: p.sampai });
  }
  promo.sort((a, b) => a.mulai.localeCompare(b.mulai));
  const tabrak = promo.findIndex((p, i) => i && p.mulai <= promo[i - 1].sampai);
  if (tabrak > 0) return { salah: `Tanggal ${promo[tabrak].nama} bertabrakan dengan ${promo[tabrak - 1].nama}` };
  return { promo };
}

module.exports = { PROMO_AWAL, KUNCI_AWAL, hargaPada, kunciDari, periksaPromo };
