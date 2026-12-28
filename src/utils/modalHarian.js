const Cabang      = require('../models/Cabang');
const Saldo       = require('../models/Saldo');
const Product     = require('../models/Product');
const ModalHarian = require('../models/ModalHarian');
const { nilaiStokProduk, FIELD_NILAI_STOK } = require('./nilaiStok');
const { nilaiDiPerjalanan } = require('./transferCabang');

const WIB_MS = 7 * 60 * 60 * 1000;

// 'YYYY-MM-DD' menurut jam WIB.
const tanggalWIB = (d = new Date()) => new Date(d.getTime() + WIB_MS).toISOString().slice(0, 10);

// Total modal satu cabang saat ini. Rumus ini juga dipakai kartu Total Aset di
// Dashboard Owner (getCabangSummary), jadi keduanya selalu sama. Nilai stok
// memakai utils/nilaiStok.js, sama dengan Ringkasan Modal di Laporan admin.
// Catatan: hanya akun tunai PERTAMA yang dihitung sebagai kas tunai (perilaku lama
// Dashboard). Akun tunai berikutnya tidak masuk kas maupun saldo digital.
async function hitungModalCabang(cabangId) {
  const [saldos, produk, diPerjalanan] = await Promise.all([
    // select wajib: dokumen Saldo memuat riwayat mutasi yang besar.
    Saldo.find({ cabang: cabangId, isActive: true }).select('akunId saldo').lean(),
    Product.find({ cabang: cabangId, type: 'fisik', isActive: true }).select(FIELD_NILAI_STOK).lean(),
    nilaiDiPerjalanan(cabangId),
  ]);
  const kasTunai     = saldos.find(s => s.akunId.startsWith('tunai'))?.saldo || 0;
  const brankas      = saldos.find(s => s.akunId === 'brankas')?.saldo || 0;
  const saldoDigital = saldos
    .filter(s => !s.akunId.startsWith('tunai') && s.akunId !== 'brankas')
    .reduce((t, s) => t + (s.saldo || 0), 0);
  const nilaiStok    = produk.reduce((t, p) => t + nilaiStokProduk(p), diPerjalanan);
  return { kasTunai, brankas, saldoDigital, nilaiStok, total: kasTunai + brankas + saldoDigital + nilaiStok };
}

// Hitung modal semua cabang aktif. simpan=false hanya mengembalikan hasilnya
// (dipakai scripts/cek_modal_harian.js untuk uji tanpa menulis).
async function catatModalHarian({ simpan = true, tanggal = tanggalWIB() } = {}) {
  const cabangs = await Cabang.find({ isActive: true }).select('_id nama owner').lean();
  const hasil = [];
  for (const c of cabangs) {
    try {
      const m = await hitungModalCabang(c._id);
      if (simpan) {
        await ModalHarian.updateOne(
          { cabang: c._id, tanggal },
          { $set: { ...m, owner: c.owner, dicatatPada: new Date() } },
          { upsert: true },
        );
      }
      hasil.push({ cabang: c._id, nama: c.nama, ...m });
    } catch (err) {
      console.error(`[modal-harian] gagal cabang ${c.nama}:`, err.message);
      hasil.push({ cabang: c._id, nama: c.nama, gagal: err.message });
    }
  }
  return { tanggal, hasil };
}

// Penjadwal: cek tiap 5 menit, catat sekali per hari di 23.50–23.59 WIB.
// Matikan dengan MODAL_HARIAN_OTOMATIS=0 (misalnya server lokal yang tersambung ke DB asli).
function mulaiPenjadwalModalHarian() {
  if (process.env.MODAL_HARIAN_OTOMATIS === '0') {
    console.log('[modal-harian] pencatatan otomatis dimatikan (MODAL_HARIAN_OTOMATIS=0)');
    return;
  }
  let sudahTanggal = null;
  let sedangJalan = false;
  const cek = async () => {
    const wib = new Date(Date.now() + WIB_MS);
    const menit = wib.getUTCHours() * 60 + wib.getUTCMinutes();
    const tgl = tanggalWIB();
    if (menit < 23 * 60 + 50 || sudahTanggal === tgl || sedangJalan) return;
    sedangJalan = true;
    try {
      const { hasil } = await catatModalHarian({ tanggal: tgl });
      sudahTanggal = tgl;
      console.log(`[modal-harian] ${tgl}: ${hasil.filter(h => !h.gagal).length}/${hasil.length} cabang tercatat`);
    } catch (err) {
      console.error('[modal-harian] gagal:', err.message);
    } finally { sedangJalan = false; }
  };
  setInterval(cek, 5 * 60 * 1000);
  cek();
}

module.exports = { tanggalWIB, hitungModalCabang, catatModalHarian, mulaiPenjadwalModalHarian };
