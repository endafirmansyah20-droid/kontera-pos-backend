// Uang servis yang digabung ke retail (saklar servisGabung, diatur Owner per cabang).
// Servis yang diambil dicatat sebagai satu penjualan (tunai, QRIS, atau transfer), jadi omset, laba, dan closing ikut
// sendiri. Yang menentukan pembalikan adalah catatan aslinya, bukan posisi saklar saat ini.
const Transaction = require('../models/Transaction');
const ServiceFinance = require('../models/ServiceFinance');
const Saldo = require('../models/Saldo');
const { Finance } = require('../models/index');
const { ubahSaldo } = require('./saldo');
const { ulangiJikaInvoiceBentrok } = require('./nomorKembar');

const PESAN_DARI_SERVIS = 'Catatan ini berasal dari Service HP. Ubah atau batalkan lewat menu Service HP.';

const salah = (message) => Object.assign(new Error(message), { status: 400 });

// akunId kosong = Kas Tunai.
async function ubahAkun(cabang, akunId, delta, keterangan, user, session) {
  if (!delta) return;
  const akun = await Saldo.findOne({ akunId: akunId || { $regex: '^tunai' }, cabang }, { _id: 1 }).session(session);
  if (!akun) throw salah(akunId ? `Akun ${akunId} sudah tidak ada di cabang ini` : 'Akun Kas Tunai cabang ini tidak ditemukan');
  await ubahSaldo(akun._id, { delta, keterangan, createdBy: user._id }, session);
}
const ubahKas = (cabang, ...sisa) => ubahAkun(cabang, null, ...sisa);

// Pilihan bayar dari layar servis → yang disimpan. Tanpa pilihan (aplikasi lama) berarti tunai.
async function bacaBayar({ metode = 'cash', akunId } = {}, cabang, session) {
  if (metode === 'cash') return { metode };
  if (!['qris', 'transfer'].includes(metode)) throw salah('Cara bayar tidak valid');
  const label = metode === 'qris' ? 'QRIS' : 'transfer';
  if (typeof akunId !== 'string' || !akunId || /^tunai/.test(akunId)) throw salah(`Pilih akun tujuan ${label}`);
  const akun = await Saldo.findOne({ akunId, cabang }, { akunId: 1, namaAkun: 1 }).session(session);
  if (!akun) throw salah('Akun tujuan tidak ditemukan');
  return { metode, akunId, namaAkun: akun.namaAkun };
}
const tandai = async (doc, bayar, session) => {
  doc.set({
    digabung: !!bayar, paymentMethod: bayar?.metode || 'cash',
    akunBayar: bayar?.akunId ? { akunId: bayar.akunId, namaAkun: bayar.namaAkun } : undefined,
  });
  await doc.save({ session });
};
const isiBayar = (b, total) => ({
  paymentMethod: b.metode, transferData: b.akunId ? { akunId: b.akunId, namaAkun: b.namaAkun, nominal: total } : undefined,
});

const angka = (doc) => {
  const total = doc.totalCost || 0;
  const modal = doc.partsCost || 0;
  return { total, modal, laba: total - modal };
};

// Menyamakan penjualan retail dengan keadaan servis. baru: servis ini baru saja dibayar.
// bayar: { metode, akunId } dari layar servis; kosong = cara bayarnya tidak diubah.
async function selaraskanServis(doc, { gabung, baru, bayar, user }, session) {
  const dibayar = doc.status === 'diambil' && doc.isPaid && !doc.isVoid;
  const tx = await Transaction.findOne({ servisRef: doc._id, isVoid: false }).session(session);
  const { total, modal, laba } = angka(doc);
  const akunLama = (tx?.paymentMethod !== 'cash' && tx?.transferData?.akunId) || null;
  const otomatis = { serviceTransactionRef: doc._id, isAuto: true };

  if (tx && !dibayar) {
    Object.assign(tx, {
      isVoid: true, voidAt: new Date(), voidBy: user._id, voidByName: user.name,
      voidReason: doc.isVoid ? `Servis ${doc.invoiceNumber} dibatalkan` : `Status servis ${doc.invoiceNumber} dimundurkan`,
    });
    await tx.save({ session });
    await ubahAkun(tx.cabang, akunLama, -tx.total, `Batal servis ${doc.invoiceNumber} (${tx.invoiceNumber})`, user, session);
    await ServiceFinance.deleteMany({ ...otomatis, digabung: true }).session(session);
    if (!doc.isVoid) await tandai(doc, null, session);
    return;
  }

  if (tx) {
    const b = bayar && await bacaBayar(bayar, tx.cabang, session);
    const pindah = !!b && (b.metode !== tx.paymentMethod || (b.akunId || null) !== akunLama);
    if (!pindah && tx.total === total && tx.totalProfit === laba) return;
    const totalLama = tx.total;
    Object.assign(tx.items[0], { sellPrice: total, subtotal: total, purchasePrice: modal, profit: laba });
    tx.set({ subtotal: total, total, totalProfit: laba, amountPaid: total, ...(pindah && isiBayar(b, total)) });
    if (!pindah && akunLama) tx.set('transferData.nominal', total);
    await tx.save({ session });
    if (pindah && akunLama !== (b.akunId || null)) {
      const ket = `Ganti cara bayar servis ${doc.invoiceNumber} (${tx.invoiceNumber})`;
      await ubahAkun(tx.cabang, akunLama, -totalLama, ket, user, session);
      await ubahAkun(tx.cabang, b.akunId, total, ket, user, session);
    } else {
      await ubahAkun(tx.cabang, akunLama, total - totalLama, `Edit biaya servis ${doc.invoiceNumber} (${tx.invoiceNumber})`, user, session);
    }
    if (pindah) await tandai(doc, b, session);
    await ServiceFinance.updateMany({ ...otomatis, digabung: true }, { $set: { amount: total } }).session(session);
    return;
  }

  if (!dibayar || !gabung || !baru || total <= 0) return;
  // Sudah tercatat di Keuangan Servis sejak masih terpisah: jangan dihitung lagi di retail.
  if (await ServiceFinance.findOne(otomatis).session(session)) return;

  const b = await bacaBayar(bayar, doc.cabang, session);
  const [jual] = await Transaction.create([{
    items: [{ productName: 'Servis HP', category: 'servis', type: 'jasa', quantity: 1, sellPrice: total, purchasePrice: modal, subtotal: total, profit: laba }],
    customerName: doc.customerName || 'Umum', customerPhone: doc.customerPhone,
    subtotal: total, total, totalProfit: laba, amountPaid: total,
    ...isiBayar(b, total), paymentStatus: 'lunas', type: 'penjualan',
    cabang: doc.cabang, cashier: user._id, cashierName: user.name, servisRef: doc._id,
    notes: [doc.invoiceNumber, doc.deviceBrand, doc.deviceModel].filter(Boolean).join(' '),
  }], { session }).catch(ulangiJikaInvoiceBentrok);
  await ubahAkun(doc.cabang, b.akunId, total, `Servis ${doc.invoiceNumber} (${jual.invoiceNumber})`, user, session);
  await tandai(doc, b, session);
  await ServiceFinance.create([{
    ...otomatis, digabung: true, type: 'pemasukan', amount: total, category: 'servis',
    description: `${doc.invoiceNumber} - ${doc.customerName || 'Pelanggan'}`,
    date: doc.paidAt || new Date(), createdBy: user._id, cabang: doc.cabang,
  }], { session });
}

// Catatan manual di Keuangan Servis. Belanja sparepart masuk kategori Pembelian Stok, karena
// modal sparepart sudah mengurangi laba servisnya; kalau tidak, laba terpotong dua kali.
const isiRetail = (c) => ({
  type: c.type, amount: c.amount, date: c.date,
  category: c.type === 'pengeluaran' && c.category === 'sparepart' ? 'Pembelian Stok' : 'Servis',
  description: `Servis: ${c.description}`,
});
const arah = (c) => (c.type === 'pemasukan' ? c.amount : -c.amount);

async function catatKeuangan(c, user, session) {
  await Finance.create([{ ...isiRetail(c), cabang: c.cabang, createdBy: user._id, servisRef: c._id }], { session });
  await ubahKas(c.cabang, arah(c), `Servis: ${c.description}`, user, session);
}
async function ubahKeuangan(lama, c, user, session) {
  await Finance.updateOne({ servisRef: c._id }, { $set: isiRetail(c) }, { session });
  await ubahKas(c.cabang, arah(c) - arah(lama), `Edit catatan servis: ${c.description}`, user, session);
}
async function hapusKeuangan(c, user, session) {
  await Finance.deleteOne({ servisRef: c._id }, { session });
  await ubahKas(c.cabang, -arah(c), `Hapus catatan servis: ${c.description}`, user, session);
}

module.exports = { PESAN_DARI_SERVIS, selaraskanServis, catatKeuangan, ubahKeuangan, hapusKeuangan };
