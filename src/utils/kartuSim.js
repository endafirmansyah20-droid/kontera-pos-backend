const Cabang         = require('../models/Cabang');
const KartuSim       = require('../models/KartuSim');
const User           = require('../models/User');
const PerangkatNotif = require('../models/PerangkatNotif');
const { ambilPengirim } = require('./kirimNotif');

const HARI = 86400000;
const MULAI_INGAT = 7;
const JEDA_MS = 30 * 60 * 1000;

const hariIni  = (kini = new Date()) => new Date(+kini + 7 * 3600000).toISOString().slice(0, 10); // WIB
const sisaHari = (habis, kini) => Math.round((Date.parse(habis) - Date.parse(hariIni(kini))) / HARI);

// Batas tahap pengingat yang sedang berlaku: 7, 3, 1, 0 (hari terakhir), -1 (sudah lewat). null = masih lama.
function tahap(sisa) {
  if (sisa > MULAI_INGAT) return null;
  if (sisa > 3) return 7;
  if (sisa > 1) return 3;
  return Math.max(sisa, -1);
}
// Tanggalnya ikut disimpan, jadi setelah diperpanjang pengingatnya mulai dari awal lagi.
const tandaTahap = (habis, kini) => { const t = tahap(sisaHari(habis, kini)); return t === null ? '' : `${habis}:${t}`; };

const kalimat = (sisa) => (sisa < 0 ? `sudah lewat ${-sisa} hari` : sisa === 0 ? 'habis hari ini' : `habis ${sisa} hari lagi`);

// Isi lonceng Owner. Waktunya sejak tahapnya mulai, supaya yang sudah dibaca tidak dianggap baru lagi.
async function untukLonceng(cabangs, kini = new Date()) {
  const daftar = await KartuSim.find({ cabang: { $in: cabangs.map(c => c._id) } }).lean();
  return daftar.flatMap(k => {
    const sisa = sisaHari(k.habis, kini);
    const t = tahap(sisa);
    if (t === null) return [];
    const nama = cabangs.find(c => String(c._id) === String(k.cabang))?.nama || '-';
    return [{
      id: `kartu-sim-${k._id}`,
      type: 'kartu_sim',
      severity: sisa <= 3 ? 'danger' : 'warning',
      title: `Kartu SIM/chip ${k.operator} ${kalimat(sisa)}`,
      message: `${k.nomor}${k.kegunaan ? ` (${k.kegunaan})` : ''}. Perpanjang masa aktifnya, lalu isi tanggal barunya di menu Cabang.`,
      meta: { cabangId: k.cabang, cabangNama: nama },
      createdAt: new Date(Date.parse(`${k.habis}T00:00:00+07:00`) - t * HARI),
    }];
  });
}

async function kabariOwner(kirim, kini = new Date()) {
  const cabangs = await Cabang.find({ isActive: true, owner: { $ne: null } }).select('nama owner').lean();
  const batas = hariIni(new Date(+kini + MULAI_INGAT * HARI));
  const kartu = await KartuSim.find({ cabang: { $in: cabangs.map(c => c._id) }, habis: { $lte: batas } }).lean();
  for (const k of kartu) {
    const tanda = tandaTahap(k.habis, kini);
    if (k.dikabari === tanda) continue;
    const cabang = cabangs.find(c => String(c._id) === String(k.cabang));
    const owner = await User.exists({ _id: cabang.owner, role: 'owner', isActive: true });
    const hp = owner ? await PerangkatNotif.find({ user: owner._id }).select('token').lean() : [];
    const hasil = await Promise.all(hp.map(async p => {
      const h = await kirim(p.token, {
        judul: `Kartu SIM/chip ${k.operator} ${kalimat(sisaHari(k.habis, kini))} · ${cabang.nama}`,
        isi: `${k.nomor}${k.kegunaan ? ` (${k.kegunaan})` : ''}. Jangan lupa diperpanjang.`,
        data: { jenis: 'kartu_sim', cabang: String(k.cabang) },
        kanal: 'pengumuman',
      });
      if (h === 'token_mati') await PerangkatNotif.deleteOne({ _id: p._id });
      return h;
    }));
    // Gangguan sementara di semua HP: dicoba lagi di pemeriksaan berikutnya.
    if (!hasil.includes('terkirim') && hasil.includes('coba_lagi')) continue;
    await KartuSim.updateOne({ _id: k._id, habis: k.habis }, { $set: { dikabari: tanda } }, { timestamps: false });
  }
}

function mulaiPengingatKartuSim() {
  let kirim;
  try { kirim = ambilPengirim(); } catch { return; } // alasannya sudah ditulis notif stok
  if (!kirim) return;
  let jalan = false;
  const cek = async () => {
    const jam = new Date(Date.now() + 7 * 3600000).getUTCHours();
    if (jalan || jam < 8 || jam >= 21) return; // tidak membunyikan HP malam-malam
    jalan = true;
    try { await kabariOwner(kirim); } catch (err) { console.error('[kartu-sim] gagal:', err.message); } finally { jalan = false; }
  };
  setInterval(cek, JEDA_MS);
  cek();
}

module.exports = { hariIni, sisaHari, tahap, tandaTahap, untukLonceng, kabariOwner, mulaiPengingatKartuSim };
