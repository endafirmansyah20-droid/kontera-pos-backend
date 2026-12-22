const mongoose = require('mongoose');
const Saldo = require('../models/Saldo');
const MutasiSaldo = require('../models/MutasiSaldo');

const cariInvoice = (...teks) => {
  for (const t of teks) {
    const cocok = /INV-\d{8}-[A-Z]*-\d+/.exec(t || '');
    if (cocok) return cocok[0];
  }
  return undefined;
};

const jalankan = async (saldoId, data, session) => {
  const { delta, atur, type, amount, keterangan, refTransaksi, createdBy } = data;
  const nilai = Number(atur !== undefined ? atur : delta);
  if (!Number.isFinite(nilai)) throw new Error('Nominal saldo tidak valid');

  // Saldo diubah langsung di database, jadi dua transaksi bersamaan tidak saling menimpa.
  const lama = await Saldo.findOneAndUpdate(
    { _id: saldoId },
    atur !== undefined
      ? { $set: { saldo: nilai }, $inc: { jumlahMutasi: 1 } }
      : { $inc: { saldo: nilai, jumlahMutasi: 1 } },
    { new: false, session, projection: { saldo: 1, jumlahMutasi: 1, cabang: 1 } }
  );
  if (!lama) throw new Error('Akun saldo tidak ditemukan');

  const saldoBefore = lama.saldo || 0;
  const saldoAfter  = atur !== undefined ? nilai : saldoBefore + nilai;
  const selisih     = saldoAfter - saldoBefore;

  await MutasiSaldo.create([{
    saldo: saldoId,
    cabang: lama.cabang,
    urut: (lama.jumlahMutasi || 0) + 1,
    type: type || (selisih >= 0 ? 'masuk' : 'keluar'),
    amount: amount !== undefined ? amount : Math.abs(selisih),
    keterangan, refTransaksi,
    invoice: cariInvoice(refTransaksi, keterangan),
    saldoBefore, saldoAfter, createdBy,
  }], { session });

  return { saldoBefore, saldoAfter };
};

// Satu-satunya jalan untuk mengubah saldo akun. Saldo dan catatan mutasinya
// disimpan bersama: dua-duanya berhasil atau dua-duanya batal.
//   delta: tambah (+) / kurang (-) dari saldo sekarang
//   atur : ganti saldo menjadi angka ini (koreksi manual)
//   type & amount: opsional, bawaannya dihitung dari perubahan saldo
// Kalau pemanggil sudah punya transaksi database, berikan `session`-nya.
exports.ubahSaldo = async (saldoId, data, session) => {
  if (session) return jalankan(saldoId, data, session);
  return exports.dalamTransaksi((s) => jalankan(saldoId, data, s));
};

exports.dalamTransaksi = async (kerja) => {
  const session = await mongoose.startSession();
  try {
    let hasil;
    await session.withTransaction(async () => { hasil = await kerja(session); });
    return hasil;
  } finally {
    await session.endSession();
  }
};

exports.cariInvoice = cariInvoice;

// Mencegah server versi ini jalan di database yang riwayatnya belum dipindah;
// kalau dibiarkan, riwayat lama tidak tampil dan nomor urutnya bentrok.
exports.pastikanRiwayatSudahDipindah = async () => {
  const belum = await Saldo.collection.countDocuments({
    'mutasi.0': { $exists: true }, jumlahMutasi: { $exists: false },
  });
  if (belum > 0) {
    throw new Error(`Riwayat mutasi ${belum} akun belum dipindah. Jalankan: node scripts/pindah_mutasi.js`);
  }
};
