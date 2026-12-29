// Satu tagihan per pemilik, untuk semua cabangnya. Dipakai halaman Cabang owner, lonceng, dan superadmin.
//
// - Cabang baru langsung aktif tanpa bayar, lalu ikut tagihan bulan berikutnya.
// - Selama masa gratis (belum pernah bayar) hanya BATAS_COBA cabang; berikutnya menunggu pembayaran.
// - Cabang yang dimatikan owner tidak dihitung. Kalau masanya sudah lewat, menyalakannya harus bayar dulu.
// - Cabang gratis selamanya tidak pernah ditagih.
// - Yang daftar saat promo tetap memakai harga promonya. Hilang kalau telat lebih dari BATAS_KUNCI hari,
//   lalu ikut harga yang berlaku saat itu.
const { KUNCI_AWAL, kunciDari } = require('./promo');

const BATAS_KUNCI = 30; // hari
const BATAS_COBA = 2; // termasuk toko pertama
const PILIHAN_BULAN = [1, 2, 3]; // lama bayar yang bisa dipilih owner
const WIB = 7 * 3600000;
const HARI = 86400000;

// Tanggal 31 ditambah sebulan menjadi akhir bulan berikutnya, bukan meloncat ke awal bulan sesudahnya.
function tambahBulan(dari, n) {
  const d = new Date(new Date(dari).getTime() + WIB);
  const tgl = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(Math.min(tgl, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return new Date(d.getTime() - WIB);
}

// 'gratis' (selamanya) | 'coba' | 'aktif' | 'menunggu' | 'mati'
function keadaanCabang(sub, cabangAktif) {
  let status = sub.status;
  if (status === 'nonaktif') {
    // Baris lama tanpa sebelumMati dan tanpa tanggal = cabang yang belum pernah dibayar.
    // menungguBayar false = owner tidak jadi membuka atau sudah mematikannya.
    if (sub.menungguBayar || (sub.menungguBayar !== false && !sub.sebelumMati && (cabangAktif || !sub.expiredAt))) return 'menunggu';
    if (!cabangAktif) return 'mati';
    status = sub.sebelumMati;
  } else if (!cabangAktif) return 'mati';
  if (status === 'gratis') return sub.expiredAt ? 'coba' : 'gratis';
  return 'aktif';
}

const gratisSelamanya = (sub) => !sub.expiredAt && (sub.status === 'gratis' || (sub.status === 'nonaktif' && sub.sebelumMati === 'gratis'));

// Berapa bulan yang kurang supaya cabang ini sejajar dengan tanggal tagihan pemiliknya.
// Selisih di bawah sehari diabaikan: tanggal yang beda sedetik jangan sampai ditagih sebulan.
function bulanKurang(mulai, sampai) {
  if (!sampai || sampai - mulai < HARI) return 0;
  let n = 1;
  while (n < 60 && tambahBulan(sampai, -n) - mulai >= HARI) n += 1;
  return n;
}

// Sudah berhenti membayar terlalu lama, jadi harga promonya tidak dipegang lagi.
function lepasKunci(c, kini) {
  if (!['aktif', 'coba', 'menunggu'].includes(c.keadaan)) return false;
  const acuan = c.sub.expiredAt || c.sub.createdAt;
  return !!acuan && kini - new Date(acuan) > BATAS_KUNCI * HARI;
}

/**
 * subs: semua langganan milik SATU pemilik, `cabang` berisi { _id, nama, isActive }.
 * ikut: id langganan gratis yang mau dijadikan berbayar (superadmin).
 */
function hitungTagihan(subs, tarif, { kini = new Date(), ikut = null } = {}) {
  const semua = subs.filter(s => s.cabang).map(s => {
    let keadaan = keadaanCabang(s, s.cabang.isActive !== false);
    if (ikut && String(s._id) === String(ikut) && keadaan === 'gratis') keadaan = 'ikut';
    return { sub: s, keadaan, langganan: s._id, cabang: s.cabang._id, nama: s.cabang.nama, berlakuSampai: s.expiredAt || null, harga: 0, bulanKurang: 0 };
  }).sort((a, b) => (b.sub.jenis === 'pertama') - (a.sub.jenis === 'pertama') || new Date(a.sub.createdAt || 0) - new Date(b.sub.createdAt || 0));

  const jalan   = semua.filter(c => ['aktif', 'coba'].includes(c.keadaan));
  const ditagih = semua.filter(c => ['aktif', 'coba', 'menunggu', 'ikut'].includes(c.keadaan));
  const pernahBayar = semua.some(c => c.sub.status === 'aktif' || c.sub.sebelumMati === 'aktif');

  // Harga: satu cabang memakai harga pertama, sisanya harga tambahan. Langganan lama (tanpa `jenis`) memakai harga lamanya.
  let pertamaTerpakai = semua.some(c => c.keadaan === 'gratis' || (ditagih.includes(c) && !c.sub.jenis));
  for (const c of ditagih) {
    if (!c.sub.jenis) { c.harga = tarif.hargaPerBulan; c.normal = c.harga; continue; }
    const tempat = pertamaTerpakai ? 'tambahan' : 'pertama';
    pertamaTerpakai = true;
    const normal = tempat === 'pertama' ? tarif.normalPertama : tarif.normalTambahan;
    c.kunci = lepasKunci(c, kini) ? kunciDari(tarif) : c.sub.kunci || KUNCI_AWAL;
    c.harga = c.kunci[tempat] ?? normal;
    c.normal = Math.max(normal, c.harga); // untuk menampilkan potongannya
  }

  const waktu = jalan.map(c => +new Date(c.berlakuSampai || 0)).filter(Boolean);
  const jatuhTempo = waktu.length ? new Date(Math.max(...waktu)) : null;
  const coba = !pernahBayar && jalan.length > 0;
  for (const c of ditagih) {
    if (!jatuhTempo) continue;
    if (['aktif', 'coba'].includes(c.keadaan)) c.bulanKurang = bulanKurang(new Date(c.berlakuSampai || kini), jatuhTempo);
    // Sisa masa gratis tidak dipungut untuk cabang yang menunggu.
    else if (!coba) c.bulanKurang = bulanKurang(new Date(Math.max(kini, new Date(c.berlakuSampai || 0))), jatuhTempo);
  }

  const menunggu = ditagih.filter(c => c.keadaan === 'menunggu');
  const kurang   = ditagih.reduce((t, c) => t + c.harga * c.bulanKurang, 0);
  const perBulan = ditagih.reduce((t, c) => t + c.harga, 0);
  // Yang harus dibayar berikutnya: menyusul dulu cabang yang ketinggalan, kalau tidak ada baru sebulan penuh.
  const minBulan = kurang > 0 && jatuhTempo > kini ? 0 : 1;
  const mulaiKurang = ditagih.filter(c => c.bulanKurang > 0).map(c => (c.keadaan === 'menunggu' ? +kini : +new Date(c.berlakuSampai || kini)));
  const tanggal = !ditagih.length ? null : menunggu.length ? new Date(kini) : kurang > 0 ? new Date(Math.min(...mulaiKurang)) : jatuhTempo || new Date(kini);

  let keadaan = 'tanpa';
  if (menunggu.length) keadaan = 'menunggu';
  else if (ditagih.length) keadaan = tanggal < kini ? 'lewat' : tanggal - kini <= 7 * HARI ? 'hampir' : coba ? 'gratis' : 'aktif';
  else if (semua.some(c => c.keadaan === 'gratis')) keadaan = 'gratis';
  else if (semua.length) keadaan = 'mati';

  // Susulan cabang (0 bulan) selalu ikut di setiap pilihan, jadi tidak bisa dilewati.
  const mulaiBayar = jatuhTempo && jatuhTempo > kini ? jatuhTempo : kini;
  const pilihan = !ditagih.length ? [] : [...(minBulan ? [] : [0]), ...PILIHAN_BULAN]
    .map(bulan => ({ bulan, jumlah: kurang + perBulan * bulan, sampai: tambahBulan(mulaiBayar, bulan) }));

  return {
    pilihan,
    semua, ditagih, jatuhTempo, tanggal, coba, keadaan, perBulan, kurang, minBulan,
    jumlah: kurang + perBulan * minBulan,
    setelahBayar: ditagih.length ? tambahBulan(mulaiBayar, minBulan) : null,
    // Berubah setiap kali ada yang dibayar, ditambah, atau dimatikan: pencegah konfirmasi dobel.
    kode: `${+(jatuhTempo || 0)}-${ditagih.map(c => `${String(c.langganan).slice(-6)}${c.bulanKurang}${c.harga}`).join('.')}`,
  };
}

// Cabang baru: 'gratis' (selamanya) | 'langsung' (aktif sampai `sampai`) | 'bayar' (menunggu) | 'tolak' (lunasi dulu)
function aturanTambah(subs, tarif, kini = new Date()) {
  const t = hitungTagihan(subs, tarif, { kini });
  if (t.semua.length && t.semua.every(c => gratisSelamanya(c.sub))) return { cara: 'gratis', sampai: null };
  if (t.ditagih.length && t.tanggal < kini) return { cara: 'tolak' };
  if (!t.jatuhTempo || t.jatuhTempo <= kini) return { cara: 'bayar' };
  // Yang sudah dimatikan tetap dihitung, supaya batasnya tidak diakali dengan mematikan cabang.
  if (t.coba && t.semua.filter(c => !gratisSelamanya(c.sub)).length >= BATAS_COBA) return { cara: 'bayar' };
  let sampai = t.jatuhTempo;
  // Sudah bayar beberapa bulan di muka: gratisnya hanya sampai pergantian bulan terdekat.
  for (let n = 1; !t.coba && n < 60 && tambahBulan(t.jatuhTempo, -n) > kini; n += 1) sampai = tambahBulan(t.jatuhTempo, -n);
  return { cara: 'langsung', sampai };
}

// Bentuk yang aman dikirim ke layar.
const untukLayar = ({ semua, ditagih, ...t }) => ({
  ...t, jumlahCabang: ditagih.length,
  cabang: semua.map(({ sub, ...c }) => c),
});

module.exports = { BATAS_COBA, BATAS_KUNCI, PILIHAN_BULAN, tambahBulan, hitungTagihan, aturanTambah, gratisSelamanya, untukLayar };
