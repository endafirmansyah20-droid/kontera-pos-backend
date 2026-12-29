// Jadwal karyawan: hanya informasi. Tidak membatasi login dan tidak ikut menghitung gaji.
const Absensi        = require('../models/Absensi');
const Cabang         = require('../models/Cabang');
const PerangkatNotif = require('../models/PerangkatNotif');
const User           = require('../models/User');
const { ShiftCabang, JadwalMinggu, IngatAbsen } = require('../models/Jadwal');
const { bacaCabang } = require('./fitur');
const { ambilPengirim } = require('./kirimNotif');

const HARI = 86400000;
const TELAT_MENIT = 15; // permintaan pemilik
const STAF = ['admin', 'karyawan'];

const tanggalWIB = (kini = new Date()) => new Date(+kini + 7 * 3600000).toISOString().slice(0, 10);
const menitWIB   = (kini = new Date()) => { const d = new Date(+kini + 7 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const tambahHari = (tgl, n) => new Date(Date.parse(tgl) + n * HARI).toISOString().slice(0, 10);
const hariKe     = (tgl) => (new Date(tgl).getUTCDay() + 6) % 7; // 0 = Senin
const seninDari  = (tgl) => tambahHari(tgl, -hariKe(tgl));
const keMenit    = (jam) => Number(jam.slice(0, 2)) * 60 + Number(jam.slice(3));

const shiftCabang = async (cabang) => (await ShiftCabang.findOne({ cabang }).lean())?.shift || [];
// Catatan yang berlaku di minggu itu: miliknya sendiri, atau yang terakhir sebelumnya.
const berlaku = (cabang, minggu) => JadwalMinggu.findOne({ cabang, minggu: { $lte: minggu } }).sort('-minggu').lean();

// Shift orang itu di tanggal itu, atau undefined.
async function shiftPada(user, cabang, tanggal) {
  const [shift, catatan] = await Promise.all([shiftCabang(cabang), berlaku(cabang, seninDari(tanggal))]);
  const id = catatan?.isi?.[String(user)]?.[hariKe(tanggal)];
  return shift.find(s => String(s._id) === id);
}

// Pengingat berlaku dari 15 menit setelah mulai sampai shift selesai, di hari yang sama.
function sedangTelat(shift, kini) {
  const mulai = keMenit(shift.mulai);
  const selesai = keMenit(shift.selesai);
  const m = menitWIB(kini);
  return m >= mulai + TELAT_MENIT && m < (selesai > mulai ? selesai : 1440);
}
const awalHari = (tgl) => new Date(`${tgl}T00:00:00+07:00`);

// Shift hari ini yang sudah lewat 15 menit dan belum diabsen, atau null.
async function lupaAbsen(user, cabang, shiftHariIni, kini = new Date()) {
  if (!shiftHariIni || !sedangTelat(shiftHariIni, kini)) return null;
  // Izin, sakit, dan cuti juga tercatat di Absensi, jadi ikut tidak diingatkan.
  if (await Absensi.exists({ user, tanggal: awalHari(tanggalWIB(kini)) })) return null;
  return (await bacaCabang(cabang, 'karyawan')).fitur.absen ? shiftHariIni : null;
}

async function ingatkan(kirim, kini = new Date()) {
  const tanggal = tanggalWIB(kini);
  const hari = hariKe(tanggal);
  const semua = await ShiftCabang.find({ 'shift.0': { $exists: true } }).lean();
  for (const { cabang, shift } of semua) {
    const telat = shift.filter(s => sedangTelat(s, kini));
    if (!telat.length || !await Cabang.exists({ _id: cabang, isActive: true })) continue;
    const isi = (await berlaku(cabang, seninDari(tanggal)))?.isi || {};
    const milik = new Map(Object.entries(isi).flatMap(([id, h]) => {
      const s = telat.find(t => String(t._id) === h?.[hari]);
      return s ? [[id, s]] : [];
    }));
    if (!milik.size) continue;
    const staf = await User.find({ _id: { $in: [...milik.keys()] }, cabang, role: { $in: STAF }, isActive: true }).select('_id').lean();
    for (const { _id } of staf) {
      const s = milik.get(String(_id));
      const hp = await PerangkatNotif.find({ user: _id }).select('token').lean();
      if (!hp.length || !await lupaAbsen(_id, cabang, s, kini)) continue;
      const tanda = `${_id}:${tanggal}`;
      try { await IngatAbsen.create({ _id: tanda }); } catch (err) { if (err.code === 11000) continue; throw err; }
      const hasil = await Promise.all(hp.map(async p => {
        const h = await kirim(p.token, {
          judul: 'Anda belum absen',
          isi: `Shift ${s.nama} mulai ${s.mulai.replace(':', '.')}. Buka menu Absensi untuk absen.`,
          data: { jenis: 'lupa_absen' },
          kanal: 'pengumuman',
        });
        if (h === 'token_mati') await PerangkatNotif.deleteOne({ _id: p._id });
        return h;
      }));
      // Gangguan sementara di semua HP: dicoba lagi semenit kemudian.
      if (!hasil.includes('terkirim') && hasil.includes('coba_lagi')) await IngatAbsen.deleteOne({ _id: tanda });
    }
  }
}

function mulaiPengingatAbsen() {
  let kirim;
  try { kirim = ambilPengirim(); } catch { return; } // alasannya sudah ditulis notif stok
  if (!kirim) return;
  let jalan = false;
  setInterval(async () => {
    if (jalan) return;
    jalan = true;
    try { await ingatkan(kirim); } catch (err) { console.error('[jadwal] gagal mengingatkan:', err.message); } finally { jalan = false; }
  }, 60 * 1000);
}

module.exports = { STAF, tanggalWIB, tambahHari, hariKe, seninDari, shiftCabang, berlaku, shiftPada, sedangTelat, lupaAbsen, ingatkan, mulaiPengingatAbsen };
