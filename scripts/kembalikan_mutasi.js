/**
 * Kebalikan pindah_mutasi.js, dipakai HANYA kalau harus kembali ke server versi lama.
 * Mutasi yang tercatat setelah pemindahan disalin balik ke array `mutasi` di Saldo.
 *
 * WAJIB: matikan server aplikasi dulu.
 *
 *   node scripts/kembalikan_mutasi.js            → hanya menampilkan
 *   node scripts/kembalikan_mutasi.js --commit   → menyalin balik
 *
 * Saldo tidak diubah, koleksi `mutasisaldos` tidak dihapus, dan aman diulang.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const MutasiSaldo = require('../src/models/MutasiSaldo');

const COMMIT = process.argv.includes('--commit');
const BATCH = 1000;

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const { host, name } = mongoose.connection;
  console.log(`Database: ${host}/${name}`);
  console.log(COMMIT ? 'MODE: MENYALIN BALIK\n' : 'MODE: hanya menampilkan (tambahkan --commit untuk menyalin balik)\n');

  const saldos = mongoose.connection.collection('saldos');
  const daftar = await saldos.aggregate([
    { $match: { jumlahMutasi: { $exists: true } } },
    { $project: { akunId: 1, jumlahMutasi: 1, lama: { $size: { $ifNull: ['$mutasi', []] } } } },
  ]).toArray();

  let gagal = 0;
  for (const a of daftar) {
    const baru = await MutasiSaldo.collection
      .find({ saldo: a._id, urut: { $gt: a.lama } }, { projection: { saldo: 0, cabang: 0, urut: 0, invoice: 0, __v: 0 } })
      .sort({ urut: 1 }).toArray();
    const cocok = a.lama + baru.length === a.jumlahMutasi;
    console.log(`  ${a.akunId.padEnd(18)} lama ${a.lama}, disalin balik ${baru.length}${cocok ? '' : ', TIDAK COCOK — dilewati'}`);
    if (!cocok) { gagal++; continue; }
    if (!COMMIT) continue;
    for (let i = 0; i < baru.length; i += BATCH) {
      const r = await saldos.updateOne(
        { _id: a._id, ...(a.lama + i > 0 ? { mutasi: { $size: a.lama + i } } : { 'mutasi.0': { $exists: false } }) },
        { $push: { mutasi: { $each: baru.slice(i, i + BATCH) } } }
      );
      if (r.matchedCount !== 1) throw new Error(`Riwayat akun ${a.akunId} berubah; matikan server lalu jalankan lagi`);
    }
    await saldos.updateOne({ _id: a._id }, { $unset: { jumlahMutasi: '' } });
  }
  if (gagal) process.exitCode = 1;
  console.log(`\n${daftar.length} akun, ${gagal} dilewati.${COMMIT && !gagal ? ' SELESAI: server versi lama boleh dinyalakan.' : ''}`);
}

main()
  .catch(e => { console.error('GAGAL:', e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
