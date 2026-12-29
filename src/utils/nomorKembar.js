// Dua penyimpanan di detik yang sama bisa mendapat nomor invoice yang sama. Ditandai
// sebagai gangguan sementara supaya withTransaction mengulang dari awal dengan nomor
// berikutnya; percobaan yang bentrok dibatalkan utuh, jadi tidak ada yang dobel.
exports.ulangiJikaInvoiceBentrok = (err) => {
  if (err.code === 11000 && err.keyPattern?.invoiceNumber) err.addErrorLabel('TransientTransactionError');
  throw err;
};
