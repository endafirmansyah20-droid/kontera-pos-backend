/**
 * Memindahkan riwayat mutasi dari array `mutasi` di dokumen Saldo ke koleksi
 * `mutasisaldos` (satu dokumen per mutasi).
 *
 * WAJIB: backup dulu, dan matikan server aplikasi supaya tidak ada transaksi masuk.
 *
 *   node scripts/pindah_mutasi.js            → hanya menampilkan, tidak menulis
 *   node scripts/pindah_mutasi.js --commit   → memindahkan
 *
 * Saldo tidak diubah dan array lama tidak dihapus. Aman diulang: _id lama dipakai
 * lagi, jadi mutasi yang sama tidak bisa masuk dua kali. Akun baru ditandai selesai
 * (`jumlahMutasi`) setelah SEMUA akun cocok.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const MutasiSaldo = require('../src/models/MutasiSaldo');
const { cariInvoice } = require('../src/utils/saldo');

const COMMIT = process.argv.includes('--commit');
const BATCH = 1000;
// `cabang` di data lama bisa berupa teks atau sisa impor berbentuk { $oid: '...' }
const keObjectId = (v) => {
  const id = String(v?.$oid || v || '');
  return /^[0-9a-f]{24}$/i.test(id) ? new mongoose.Types.ObjectId(id) : undefined;
};

const keDokumen = (akun, m, i) => {
  const dok = {
    _id: m._id, saldo: akun._id, cabang: keObjectId(akun.cabang), urut: i + 1,
    type: m.type,
    // Mutasi brankas lama tidak menyimpan nominal; dihitung dari saldo sebelum & sesudah
    amount: m.amount ?? Math.abs((m.saldoAfter || 0) - (m.saldoBefore || 0)),
    keterangan: m.keterangan, refTransaksi: m.refTransaksi,
    invoice: cariInvoice(m.refTransaksi, m.keterangan),
    saldoBefore: m.saldoBefore, saldoAfter: m.saldoAfter,
    createdBy: m.createdBy, createdAt: m.createdAt, updatedAt: m.updatedAt || m.createdAt,
  };
  for (const k of Object.keys(dok)) if (dok[k] === undefined) delete dok[k];
  return dok;
};

const sidik = (d) => JSON.stringify([
  String(d._id), d.urut, d.type, d.amount, d.keterangan ?? null, d.refTransaksi ?? null,
  d.saldoBefore ?? null, d.saldoAfter ?? null, d.createdBy ? String(d.createdBy) : null, +new Date(d.createdAt),
]);

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const { host, name } = mongoose.connection;
  console.log(`Database: ${host}/${name}`);
  console.log(COMMIT ? 'MODE: MEMINDAHKAN\n' : 'MODE: hanya menampilkan (tambahkan --commit untuk memindahkan)\n');

  const saldos  = mongoose.connection.collection('saldos');
  const mutasis = MutasiSaldo.collection;
  const daftar = await saldos.aggregate([
    { $match: { 'mutasi.0': { $exists: true }, jumlahMutasi: { $exists: false } } },
    { $project: { akunId: 1, cabang: 1, jumlah: { $size: '$mutasi' } } },
  ]).toArray();
  if (!daftar.length) { console.log('Tidak ada riwayat yang perlu dipindah.'); return; }

  if (COMMIT) await MutasiSaldo.init(); // indeks harus ada sebelum menyalin

  const siap = [];
  let total = 0, masalah = 0;
  for (const { _id, akunId, jumlah } of daftar) {
    const akun = await saldos.findOne({ _id }, { projection: { mutasi: 1, saldo: 1, cabang: 1 } });
    const dok = akun.mutasi.map((m, i) => keDokumen(akun, m, i));
    const tanpaNominal = akun.mutasi.filter(m => m.amount === undefined || m.amount === null).length;
    const cacat = dok.filter(d => !d._id || !d.type || !d.createdAt).length;
    const kembar = dok.length - new Set(dok.map(d => String(d._id))).size;
    const saldoCocok = Math.abs((dok[dok.length - 1].saldoAfter ?? NaN) - akun.saldo) < 1;
    let catatan = `${jumlah} mutasi`;
    if (tanpaNominal) catatan += `, ${tanpaNominal} nominal dihitung ulang`;
    if (!saldoCocok) catatan += ', PERHATIAN: saldo beda dengan mutasi terakhir (saldo tidak diubah)';
    if (cacat || kembar) { masalah++; catatan += `, MASALAH: ${cacat} tidak lengkap, ${kembar} kembar`; }

    if (COMMIT && !cacat && !kembar) {
      for (let i = 0; i < dok.length; i += BATCH) {
        try {
          await mutasis.insertMany(dok.slice(i, i + BATCH), { ordered: false });
        } catch (e) {
          // 11000 = sudah tersalin pada percobaan sebelumnya; dipastikan lagi di pencocokan
          const galat = [].concat(e.writeErrors || []);
          if (e.code !== 11000 || galat.some(g => g.code !== 11000)) throw e;
        }
      }
      let i = 0, beda = 0;
      for await (const d of mutasis.find({ saldo: _id }).sort({ urut: 1 })) {
        if (i >= dok.length || sidik(d) !== sidik(dok[i])) beda++;
        i++;
      }
      if (beda || i !== dok.length) { masalah++; catatan += `, TIDAK COCOK: ${beda} beda, ${i} tersalin`; }
      else { siap.push({ _id, jumlah: dok.length }); catatan += ', cocok'; }
    }
    total += jumlah;
    console.log(`  ${akunId.padEnd(18)} ${String(akun.cabang || '-').padEnd(26)} ${catatan}`);
  }

  console.log(`\nTotal: ${daftar.length} akun, ${total} mutasi, ${masalah} bermasalah`);
  if (masalah) { process.exitCode = 1; console.log('BERHENTI: ada yang tidak cocok. Belum ada akun yang ditandai selesai; tetap pakai server versi lama.'); return; }
  if (!COMMIT) return;

  for (const { _id, jumlah } of siap) {
    const r = await saldos.updateOne({ _id, mutasi: { $size: jumlah } }, { $set: { jumlahMutasi: jumlah } });
    if (r.matchedCount !== 1) {
      process.exitCode = 1;
      console.log(`BERHENTI: riwayat akun ${_id} berubah saat dipindah. Matikan server, lalu jalankan lagi.`);
      return;
    }
  }
  console.log('SELESAI: semua riwayat cocok. Server versi baru boleh dinyalakan.');
}

main()
  .catch(e => { console.error('GAGAL:', e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
