// Hitungan slip gaji. Murni (tanpa database) supaya mudah diuji.
const rp = (n) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
const bulat = Math.round;

// Bagian yang angkanya boleh diganti Owner di satu slip.
const BISA_DIKOREKSI = ['gajiPokok', 'uangHarian', 'lembur', 'premiHadir', 'tunjangan', 'tidakMasuk', 'minus'];

// Kode baris buatan Owner (Aturan Gaji) di slip dan di koreksi.
const kodeBuatan = (b) => `buatan_${b._id}`;

const pecah = (bulan) => bulan.split('-').map(Number);
const jumlahHari = (bulan) => { const [y, m] = pecah(bulan); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

// Awal bulan dan awal bulan berikutnya, dalam WIB.
const rentangBulan = (bulan) => {
  const [y, m] = pecah(bulan);
  const wib = 7 * 60 * 60 * 1000;
  return { mulai: new Date(Date.UTC(y, m - 1, 1) - wib), akhir: new Date(Date.UTC(y, m, 1) - wib) };
};

// Bulan penuh sejak mulai kerja sampai akhir bulan slip.
function masaKerjaBulan(mulaiKerja, bulan) {
  if (!mulaiKerja) return 0;
  const [y, m] = pecah(bulan);
  const [ty, tm, td] = mulaiKerja.split('-').map(Number);
  return Math.max(0, (y - ty) * 12 + (m - tm) + (jumlahHari(bulan) >= td ? 0 : -1));
}
const teksMasaKerja = (n) => [n >= 12 && `${Math.floor(n / 12)} tahun`, n % 12 > 0 && `${n % 12} bulan`].filter(Boolean).join(' ') || 'kurang dari 1 bulan';
const teksDurasi = (menit) => [menit >= 60 && `${Math.floor(menit / 60)} jam`, menit % 60 > 0 && `${menit % 60} menit`].filter(Boolean).join(' ');

// Dibulatkan ke bawah ke ratusan supaya karyawan tidak terpotong lebih dari bagiannya.
const bagiMinus = (total, orang) => (orang > 0 ? Math.floor(total / orang / 100) * 100 : 0);

/**
 * rekap: { hadir, izin, sakit, cuti, menitLembur, cutiSebelumnya }
 * minus: { total, orang, ikut }
 * buatan: pendapatan/potongan buatan Owner yang berlaku untuk orang ini
 * koreksi.tambahan: [{ jenis, nama, nilai }], hanya untuk slip bulan ini
 * tanpaAbsen: absen dimatikan di bulan itu; dianggap masuk penuh kecuali yang diketik Owner
 *   di koreksi.hariTidakMasuk dan koreksi.menitLembur.
 * selesai: bulan sudah berakhir. Selama belum, hari yang belum dijalani tidak dianggap tidak masuk.
 */
function hitungSlip({ aturan, data, rekap, minus, koreksi = {}, buatan = [], bulan, selesai, tanpaAbsen = false }) {
  const hariBulan = jumlahHari(bulan);
  const hariWajibPenuh = Math.max(1, hariBulan - aturan.liburSebulan);

  // Karyawan yang mulai di tengah bulan hanya dihitung sejak hari pertamanya.
  let hariAktif = hariBulan;
  if (data.mulaiKerja?.startsWith(bulan)) hariAktif = hariBulan - Number(data.mulaiKerja.slice(8)) + 1;
  else if (data.mulaiKerja && data.mulaiKerja.slice(0, 7) > bulan) hariAktif = 0;
  const sebagian = hariAktif < hariBulan;
  const hariWajib = sebagian ? bulat(hariAktif * hariWajibPenuh / hariBulan) : hariWajibPenuh;

  const libur = tanpaAbsen ? Math.min(hariWajib, koreksi.hariTidakMasuk || 0) : 0;
  if (tanpaAbsen) rekap = { hadir: hariWajib - libur, izin: 0, sakit: 0, cuti: 0, menitLembur: koreksi.menitLembur || 0, cutiSebelumnya: rekap.cutiSebelumnya };

  const sisaCuti = aturan.cuti.aktif ? Math.max(0, aturan.cuti.jatah - (rekap.cutiSebelumnya || 0)) : 0;
  const cutiDibayar = Math.min(rekap.cuti, sisaCuti);
  const tercatat = rekap.izin + rekap.sakit + rekap.cuti - cutiDibayar;
  const tidakMasuk = tanpaAbsen ? libur : selesai ? Math.max(0, hariWajib - rekap.hadir - cutiDibayar) : tercatat;

  const pokok = sebagian ? bulat(data.gajiPokok * hariWajib / hariWajibPenuh) : data.gajiPokok;
  // Potongan tidak pernah melebihi gaji pokoknya (mis. sama sekali tidak masuk).
  const perHari = data.gajiPokok / aturan.hariKerja;
  const lamaKerja = masaKerjaBulan(data.mulaiKerja, bulan);
  const tingkat = [...(aturan.tunjangan.tingkat || [])].sort((a, b) => b.tahun - a.tahun).find(t => lamaKerja >= t.tahun * 12);
  const bagian = minus.ikut ? bagiMinus(minus.total, minus.orang) : 0;

  const auto = {
    gajiPokok:  { nama: 'Gaji pokok', aktif: true, nilai: pokok, ket: sebagian ? `mulai kerja di bulan ini, ${hariWajib} dari ${hariWajibPenuh} hari` : '' },
    uangHarian: { nama: 'Uang harian', aktif: aturan.uangHarian.aktif, nilai: rekap.hadir * aturan.uangHarian.nilai, ket: `${rekap.hadir} hari x ${rp(aturan.uangHarian.nilai)}` },
    lembur:     { nama: 'Lembur', aktif: aturan.lembur.aktif, nilai: bulat(rekap.menitLembur * aturan.lembur.nilai / 60), ket: rekap.menitLembur ? `${teksDurasi(rekap.menitLembur)} x ${rp(aturan.lembur.nilai)}/jam` : '' },
    premiHadir: { nama: 'Premi hadir', aktif: aturan.premiHadir.aktif, nilai: tidakMasuk === 0 && rekap.hadir > 0 && !sebagian ? aturan.premiHadir.nilai : 0, ket: tidakMasuk ? 'hangus karena ada hari tidak masuk' : 'masuk penuh' },
    tunjangan:  { nama: 'Tunjangan masa kerja', aktif: aturan.tunjangan.aktif, nilai: tingkat?.nilai || 0, ket: data.mulaiKerja ? teksMasaKerja(lamaKerja) : 'tanggal mulai kerja belum diisi' },
    tidakMasuk: { nama: 'Tidak masuk', aktif: true, nilai: Math.min(pokok, bulat(tidakMasuk * perHari)), ket: tidakMasuk ? `${tidakMasuk} hari x ${rp(perHari)}` : '' },
    minus:      { nama: 'Minus tutup buku', aktif: aturan.minus.aktif && minus.ikut, nilai: bagian, ket: minus.total ? `${rp(minus.total)} dibagi ${minus.orang} orang` : '' },
  };
  // Yang belum mulai bekerja di bulan ini belum mendapat apa pun.
  for (const b of buatan) auto[kodeBuatan(b)] = { nama: b.nama, aktif: true, nilai: hariAktif > 0 ? b.nilai : 0, ket: '', buatan: true };
  const kodeJenis = (jenis) => buatan.filter(b => b.jenis === jenis).map(kodeBuatan);

  const baris = (kode) => {
    const a = auto[kode];
    const diubah = koreksi[kode] != null && koreksi[kode] !== a.nilai;
    return { kode, nama: a.nama, ket: diubah ? '' : a.ket, nilai: diubah ? koreksi[kode] : a.nilai, otomatis: a.nilai, ketOtomatis: a.ket, diubah, aktif: a.aktif || diubah, ...(a.buatan && { buatan: true }) };
  };
  const manual = (kode, nama) => ({ kode, nama, ket: koreksi[`${kode}Ket`] || '', nilai: koreksi[kode] || 0, otomatis: 0, diubah: false, aktif: true, manual: true });
  const tambahan = (jenis) => (koreksi.tambahan || []).filter(b => b.jenis === jenis)
    .map((b, i) => ({ kode: `tambahan_${jenis}_${i}`, nama: b.nama, ket: '', nilai: b.nilai, otomatis: b.nilai, diubah: false, aktif: true, tambahan: true }));

  const pendapatan = [...['gajiPokok', 'uangHarian', 'lembur', 'premiHadir', 'tunjangan', ...kodeJenis('pendapatan')].map(baris), manual('bonus', 'Bonus'), ...tambahan('pendapatan')].filter(b => b.aktif);
  const potongan = [...['tidakMasuk', 'minus', ...kodeJenis('potongan')].map(baris), manual('potonganLain', 'Potongan lain'), ...tambahan('potongan')].filter(b => b.aktif);
  const jumlah = (a) => a.reduce((s, b) => s + b.nilai, 0);
  const totalPendapatan = jumlah(pendapatan);
  const totalPotongan = jumlah(potongan);

  return {
    pendapatan, potongan, totalPendapatan, totalPotongan, bersih: totalPendapatan - totalPotongan,
    hari: {
      masuk: rekap.hadir, wajib: hariWajib, tidakMasuk, izin: rekap.izin, sakit: rekap.sakit, cuti: rekap.cuti, cutiDibayar,
      ...(aturan.cuti.aktif && { sisaCuti: sisaCuti - cutiDibayar }),
    },
  };
}

module.exports = { hitungSlip, bagiMinus, rentangBulan, jumlahHari, kodeBuatan, BISA_DIKOREKSI };
