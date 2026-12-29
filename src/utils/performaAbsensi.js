// Nilai absensi satu karyawan dalam satu bulan (cara menilai disetujui pemilik 30 Des 2026).
// Hanya informasi: tidak dipakai menghitung gaji.
const Absensi         = require('../models/Absensi');
const PengaturanFitur = require('../models/PengaturanFitur');
const { ShiftCabang } = require('../models/Jadwal');
const { absenPernahMati } = require('./fitur');
const J = require('./jadwal');

const POIN = { tepat: 100, telat: 70, telatLama: 40, alpa: 0 }; // jenis lain tidak dinilai
const TEPAT_MENIT = 15, TELAT_MENIT = 60;
const LABEL = [[95, 'Sangat baik'], [85, 'Baik'], [70, 'Cukup baik'], [50, 'Kurang baik'], [0, 'Buruk']];
const labelNilai = (n) => LABEL.find(([batas]) => n >= batas)[1];

const pada = (tgl, jam) => new Date(`${tgl}T${jam}:00+07:00`);
const selesaiShift = (tgl, s) => pada(s.selesai > s.mulai ? tgl : J.tambahHari(tgl, 1), s.selesai);

async function performaAbsensi({ user, cabangIds, owner, bulan, kini = new Date() }) {
  const awal = `${bulan}-01`;
  const jumlahHari = new Date(Date.UTC(Number(bulan.slice(0, 4)), Number(bulan.slice(5)), 0)).getUTCDate();
  const tanggal = Array.from({ length: jumlahHari }, (_, i) => J.tambahHari(awal, i));
  const sekarang = String(user.cabang?._id || user.cabang);
  const [catatan, aturan] = await Promise.all([
    Absensi.find({ user: user._id, cabang: { $in: cabangIds }, tanggal: { $gte: pada(awal, '00:00'), $lte: pada(tanggal[jumlahHari - 1], '00:00') } })
      .select('cabang tanggal status approvalStatus checkIn.waktu shift').lean(),
    PengaturanFitur.findOne({ owner }).select('riwayatAbsen').lean(),
  ]);
  const milik = new Map(catatan.map(a => [J.tanggalWIB(a.tanggal), a]));

  // Jadwal dibaca dari cabang tempat orang itu absen hari itu; tanpa catatan, cabangnya sekarang.
  const cabangs = [...new Set([sekarang, ...catatan.map(a => String(a.cabang))])];
  const minggu = [...new Set(tanggal.map(J.seninDari))];
  const [shiftRows, mingguan] = await Promise.all([
    ShiftCabang.find({ cabang: { $in: cabangs } }).lean(),
    Promise.all(cabangs.flatMap(c => minggu.map(async m => [`${c}|${m}`, (await J.berlaku(c, m))?.isi?.[String(user._id)] || {}]))),
  ]);
  const jadwal = new Map(mingguan);
  const shiftDi = (cabang, id, tgl) => {
    const r = shiftRows.find(x => String(x.cabang) === cabang);
    return r?.shift.find(s => String(s._id) === id) || r?.dihapus?.find(s => String(s._id) === id && tgl < s.sampai);
  };

  const hariIni = J.tanggalWIB(kini);
  const mulaiKerja = user.createdAt ? J.tanggalWIB(user.createdAt) : '';
  // Akun nonaktif hanya dinilai sampai absen terakhirnya.
  const terakhir = user.isActive === false ? [...milik.keys()].sort().pop() || '' : hariIni;

  const hari = tanggal.map(tgl => {
    const a = milik.get(tgl);
    const cabang = a ? String(a.cabang) : sekarang;
    const nilai = jadwal.get(`${cabang}|${J.seninDari(tgl)}`)?.[J.hariKe(tgl)];
    // Jam shift saat check-in disimpan bersama absennya, jadi mengubah jam shift tidak mengubah nilai lama.
    const shift = nilai && nilai !== 'libur' ? (a?.shift?.mulai ? a.shift : shiftDi(cabang, nilai, tgl)) : null;
    const isi = { tanggal: tgl, ...(shift && { shift: { nama: shift.nama, mulai: shift.mulai, selesai: shift.selesai } }), ...(a && { absensi: a._id }) };
    if (a?.status === 'hadir' && a.checkIn?.waktu) {
      isi.jam = a.checkIn.waktu;
      if (!shift) return { ...isi, jenis: 'luar' };
      const telat = Math.max(0, Math.floor((a.checkIn.waktu - pada(tgl, shift.mulai)) / 60000));
      return { ...isi, telat, jenis: telat <= TEPAT_MENIT ? 'tepat' : telat <= TELAT_MENIT ? 'telat' : 'telatLama' };
    }
    if (a && a.status !== 'hadir' && a.approvalStatus !== 'ditolak') return { ...isi, jenis: a.status, ...(a.approvalStatus === 'pending' && { menunggu: true }) };
    if (nilai === 'libur') return { ...isi, jenis: 'libur' };
    if (!shift || tgl < mulaiKerja || tgl > terakhir) return { ...isi, jenis: tgl > hariIni && shift ? 'nanti' : 'kosong' };
    if (selesaiShift(tgl, shift) > kini) return { ...isi, jenis: 'nanti' };
    const mati = absenPernahMati(aturan?.riwayatAbsen, cabang, pada(tgl, '00:00'), pada(J.tambahHari(tgl, 1), '00:00'));
    return { ...isi, jenis: mati ? 'kosong' : 'alpa' };
  });

  const hitung = {};
  for (const h of hari) hitung[h.jenis] = (hitung[h.jenis] || 0) + 1;
  const dinilai = hari.filter(h => h.jenis in POIN);
  const nilai = dinilai.length ? Math.round(dinilai.reduce((t, h) => t + POIN[h.jenis], 0) / dinilai.length) : null;
  return {
    bulan, hari, hitung, nilai, label: nilai === null ? null : labelNilai(nilai),
    hariKerja: dinilai.length, hadir: dinilai.filter(h => h.jenis !== 'alpa').length,
  };
}

module.exports = { performaAbsensi, labelNilai };
