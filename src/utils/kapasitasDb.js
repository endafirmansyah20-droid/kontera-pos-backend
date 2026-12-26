const mongoose = require('mongoose');
const PengaturanPlatform = require('../models/PengaturanPlatform');
const kabariSuperadmin = require('./kabariSuperadmin');

// Batas paket MongoDB Atlas. Ganti lewat BATAS_DB_MB di .env kalau paketnya dinaikkan.
const BATAS_MB = Number(process.env.BATAS_DB_MB) || 512;
const PERINGATAN = 80; // persen
const ULANG_KABAR_MS = 7 * 86400000;

async function ukur() {
  const klien = mongoose.connection.getClient();
  let nama;
  try { nama = (await klien.db().admin().listDatabases({ nameOnly: true })).databases.map(d => d.name); }
  catch { nama = [mongoose.connection.name]; } // akun database tidak boleh melihat daftar
  let byte = 0;
  for (const n of nama.filter(n => !['admin', 'local', 'config'].includes(n))) {
    const s = await klien.db(n).stats();
    byte += s.dataSize + s.indexSize;
  }
  const terpakaiMB = Math.round((byte / 1048576) * 10) / 10;
  return { terpakaiMB, batasMB: BATAS_MB, persen: Math.round((terpakaiMB / BATAS_MB) * 100), peringatan: PERINGATAN };
}

async function periksa() {
  const k = await ukur();
  const { kapasitasDikabariPada } = await PengaturanPlatform.ambil();
  if (k.persen < PERINGATAN) return false;
  if (kapasitasDikabariPada && Date.now() - new Date(kapasitasDikabariPada) < ULANG_KABAR_MS) return false;
  await PengaturanPlatform.updateOne({ _id: 'platform' }, { $set: { kapasitasDikabariPada: new Date() } }, { upsert: true });
  await kabariSuperadmin('Database hampir penuh', `Terpakai ${k.persen}% (${Math.round(k.terpakaiMB)} dari ${k.batasMB} MB). Kalau penuh, toko tidak bisa menyimpan transaksi.`, 'database_penuh');
  return true;
}

function mulaiPemantauKapasitas() {
  if (!require('./kirimNotif').ambilPengirim()) return; // hanya server sungguhan yang mengirim kabar
  const cek = () => periksa().catch(err => console.error('[kapasitas] gagal:', err.message));
  setTimeout(cek, 2 * 60 * 1000);
  setInterval(cek, 86400000);
}

module.exports = { ukur, periksa, mulaiPemantauKapasitas };
