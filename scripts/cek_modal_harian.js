/**
 * CEK MODAL HARIAN
 * ----------------
 * Menampilkan total modal tiap cabang aktif saat ini (kas tunai + brankas +
 * saldo digital + nilai stok), dengan rumus yang sama seperti pencatatan malam.
 *
 *   node scripts/cek_modal_harian.js            → hanya menampilkan, TIDAK menulis
 *   node scripts/cek_modal_harian.js --commit   → simpan sebagai catatan hari ini (WIB)
 *
 * --commit dipakai bila pencatatan malam terlewat (server mati), dan hanya
 * benar bila dijalankan pada hari yang sama, sebelum toko buka keesokan harinya.
 */
const mongoose = require('mongoose');
require('dotenv').config();
const { catatModalHarian } = require('../src/utils/modalHarian');

const rp = (n) => 'Rp ' + Math.round(n || 0).toLocaleString('id-ID');

(async () => {
  const commit = process.argv.includes('--commit');
  await mongoose.connect(process.env.MONGODB_URI);
  const { tanggal, hasil } = await catatModalHarian({ simpan: commit });
  console.log(`${commit ? 'DISIMPAN' : 'UJI (tidak disimpan)'} — tanggal ${tanggal}\n`);
  let total = 0;
  for (const h of hasil) {
    if (h.gagal) { console.log(`  ${h.nama}: GAGAL ${h.gagal}`); continue; }
    total += h.total;
    console.log(`  ${h.nama.padEnd(24)} kas ${rp(h.kasTunai)} · brankas ${rp(h.brankas)} · digital ${rp(h.saldoDigital)} · stok ${rp(h.nilaiStok)} = ${rp(h.total)}`);
  }
  console.log(`\n  TOTAL ${hasil.length} cabang: ${rp(total)}`);
  await mongoose.disconnect();
})().catch(async (err) => { console.error(err); await mongoose.disconnect(); process.exit(1); });
