const Saldo = require('../models/Saldo');
const { ubahSaldo } = require('./saldo');

// Bayar campuran: sebagian tunai, sisanya QRIS atau transfer.
// Kedua bagian dicatat di server dalam transaksi database yang sama dengan penjualannya,
// berbeda dari QRIS/transfer biasa yang saldonya ditambah oleh aplikasi kasir.
const LABEL = { qris: 'QRIS', transfer: 'Transfer' };
const salah = (message) => Object.assign(new Error(message), { status: 400 });

const cariKas  = (cabangQ, session) =>
  Saldo.findOne({ akunId: { $regex: '^tunai' }, ...cabangQ }, { _id: 1, saldo: 1 }).session(session);
const cariAkun = (akunId, cabangQ, session) =>
  Saldo.findOne({ akunId, ...cabangQ }, { _id: 1, saldo: 1, akunId: 1, namaAkun: 1 }).session(session);

// Data dari kasir → bagian yang disimpan. Sisanya dihitung server dari total, bukan dikirim kasir.
exports.susunCampuran = async (data, total, cabangQ, session) => {
  const { tunai, metode, akunId } = data || {};
  if (!Number.isInteger(tunai) || tunai <= 0) throw salah('Isi jumlah yang dibayar tunai');
  if (tunai >= total) throw salah('Tunai sudah cukup, pakai pembayaran Tunai saja');
  if (!LABEL[metode]) throw salah('Pilih QRIS atau Transfer untuk sisanya');
  if (typeof akunId !== 'string' || !akunId || /^tunai/.test(akunId)) throw salah(`Pilih akun tujuan ${LABEL[metode]}`);
  const akun = await cariAkun(akunId, cabangQ, session);
  if (!akun) throw salah('Akun tujuan tidak ditemukan');
  return { tunai, sisa: total - tunai, metode, akunId, namaAkun: akun.namaAkun };
};

// Menambah (+) atau mengurangi (-) Kas Tunai dan akun tujuan. `ket(label)` menyusun keterangan mutasinya.
exports.catatCampuran = async (campuran, { tunai, sisa }, ket, cabangQ, userId, session) => {
  const catat = async (akun, delta, label) => {
    if (!akun || !delta) return;
    await ubahSaldo(akun._id, {
      delta, type: delta > 0 ? 'masuk' : 'keluar', amount: Math.abs(delta), keterangan: ket(label), createdBy: userId,
    }, session);
  };
  await catat(await cariKas(cabangQ, session), tunai, 'Tunai');
  await catat(await cariAkun(campuran.akunId, cabangQ, session), sisa, LABEL[campuran.metode]);
};

// Tahap agregasi: satu transaksi → satu baris per cara bayar (`bayar.metode`, `bayar.nominal`),
// supaya laporan per metode menghitung bagian tunai dan QRIS/transfer di tempatnya masing-masing.
exports.PECAH_METODE = [
  { $set: { bayar: { $cond: [
    { $eq: ['$paymentMethod', 'campuran'] },
    [{ metode: 'cash', nominal: '$campuran.tunai' }, { metode: '$campuran.metode', nominal: '$campuran.sisa' }],
    [{ metode: '$paymentMethod', nominal: '$total' }],
  ] } } },
  { $unwind: '$bayar' },
];
