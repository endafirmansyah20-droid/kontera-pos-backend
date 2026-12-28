const Saldo = require('../models/Saldo');
const Transaction = require('../models/Transaction');
const { Finance } = require('../models/index');
const { ubahSaldo } = require('./saldo');

// Penjualan yang dibayar "hutang" punya satu catatan piutang di Keuangan.
// Kalau penjualannya dibatalkan atau harganya diedit, catatan itu harus ikut.
const cari = (transaction, cabangQ, session) =>
  Finance.findOne({ type: 'piutang', reference: transaction.invoiceNumber, ...cabangQ }).session(session);

// Piutang yang sudah lunas pernah menambah saldo akun penerimanya (kosong = kas tunai)
const ubahAkunPenerima = async (piutang, delta, keterangan, cabangQ, userId, session) => {
  if (!piutang.isPaid || !delta) return;
  const akun = await Saldo.findOne({ akunId: piutang.sumberDana || { $regex: '^tunai' }, ...cabangQ }, { _id: 1, saldo: 1 }).session(session);
  if (!akun) return;
  await ubahSaldo(akun._id, { delta, type: delta > 0 ? 'masuk' : 'keluar', amount: Math.abs(delta), keterangan, createdBy: userId }, session);
};

exports.cariPiutang = cari;

// Piutang dilunasi lewat catatan Keuangan: penjualannya ikut ditandai lunas,
// supaya tidak bisa dilunasi sekali lagi di tab Hutang Pelanggan.
exports.lunasiPenjualan = async (piutang, metode, cabangQ, userId, session) => {
  if (piutang.type !== 'piutang' || !piutang.reference) return;
  const tx = await Transaction.findOne({ invoiceNumber: piutang.reference, paymentMethod: 'hutang', isVoid: { $ne: true }, ...cabangQ }).session(session);
  if (!tx) return;
  if (tx.paymentStatus === 'lunas') throw { status: 400, message: 'Hutang ini sudah dilunasi' };
  await Transaction.updateOne({ _id: tx._id },
    { $set: { paymentStatus: 'lunas', paidAt: new Date(), paidBy: userId, paidWithMetode: metode } }, { session });
};

// Tidak ada catatannya berarti sudah dihapus lewat Keuangan, dan saldonya sudah dikembalikan di sana.
exports.batalkanPiutang = async (transaction, cabangQ, userId, session) => {
  const piutang = await cari(transaction, cabangQ, session);
  if (!piutang) return;
  await ubahAkunPenerima(piutang, -piutang.amount, `VOID Bayar Hutang | ${transaction.invoiceNumber}`, cabangQ, userId, session);
  await Finance.deleteOne({ _id: piutang._id }, { session });
};

exports.sesuaikanPiutang = async (transaction, selisih, cabangQ, userId, session) => {
  const piutang = await cari(transaction, cabangQ, session);
  if (!piutang) return;
  await ubahAkunPenerima(piutang, selisih, `Edit harga jual ${transaction.invoiceNumber} — penyesuaian bayar hutang`, cabangQ, userId, session);
  await Finance.updateOne({ _id: piutang._id }, { $inc: { amount: selisih } }, { session });
};
