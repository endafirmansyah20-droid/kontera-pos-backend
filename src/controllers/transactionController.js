const { awalHari } = require('../utils/waktu');
const mongoose = require('mongoose');
const { tolak, PESAN_FITUR, PESAN_IZIN, hariWIB } = require('../utils/fitur');
const Transaction = require('../models/Transaction');
const { earnPointsAfterTransaction, hitungPoin } = require('./pointController');
const Product = require('../models/Product');
const Saldo = require('../models/Saldo');
const MutasiSaldo = require('../models/MutasiSaldo');
const { ubahSaldo, dalamTransaksi } = require('../utils/saldo');
const { deductStockFIFO } = require('../utils/stokFifo');
const { ulangiJikaInvoiceBentrok } = require('../utils/nomorKembar');
const { susunCampuran, catatCampuran } = require('../utils/bayarCampuran');
const { PESAN_DARI_SERVIS } = require('../utils/servisRetail');
const { batalkanPiutang, sesuaikanPiutang, cariPiutang } = require('../utils/piutangTransaksi');
const { kabariMinus } = require('../utils/notifMinus');
const { Customer, Finance, StockLog } = require('../models/index');

// Saldo yang dikoreksi saat batal/edit harus milik cabang transaksi itu. Kalau akunnya
// tidak ada di cabang tersebut, jangan mengambil akun bernama sama milik toko lain.
const cabangTransaksi = (transaction, req) =>
  transaction.cabang ? { cabang: transaction.cabang } : (req.cabangFilter || {});

// Izin batal/edit dari Owner. Karyawan yang diizinkan pun hanya untuk transaksi hari ini (WIB).
// Mengembalikan pesan penolakan, atau null kalau boleh.
const cekIzinUbah = (req, izin, transactionDate) => {
  if (!req.izin[izin]) return PESAN_IZIN[izin];
  if (req.user.role === 'karyawan' && hariWIB(transactionDate) !== hariWIB(Date.now())) {
    return `Karyawan hanya bisa ${izin === 'batal' ? 'membatalkan' : 'mengubah'} transaksi hari ini`;
  }
  return null;
};

exports.createTransaction = async (req, res) => {
  const { items, customerName, customerPhone, customerId, paymentMethod, amountPaid, discount, notes, type, isGrosir } = req.body;
  if (req.user.role === 'owner' && req.user.cabang?.isActive === false) {
    return res.status(400).json({ success: false, message: 'Cabang ini nonaktif, tidak bisa dipakai transaksi' });
  }
  if (paymentMethod === 'hutang' && !req.fitur.hutang) return tolak(res, PESAN_FITUR.hutang);
  if (isGrosir === true && !req.fitur.grosir) return tolak(res, PESAN_FITUR.grosir);
  const session = await mongoose.startSession();
  let transaction;
  let earnedPoints = 0;

  try {
    await session.withTransaction(async () => {
      const processedItems = [];
      let subtotal = 0;
      let totalProfit = 0;

      for (const item of items) {
        let purchasePrice = 0;
        let productData = null;

        const isRealProduct = item.productId &&
          !item.productId.toString().startsWith('d-') &&
          !item.productId.toString().startsWith('trf-') &&
          !item.productId.toString().startsWith('tt-') &&
          !item.productId.toString().startsWith('transfer-') &&
          !item.productId.toString().startsWith('digital-') &&
          !item.productId.toString().startsWith('jasa-');

        if (isRealProduct) {
          const product = await Product.findOne({ _id: item.productId, ...(req.cabangFilter || {}) }).session(session);
          if (!product) throw new Error(`Produk ${item.productName} tidak ditemukan`);

          if (product.type === 'fisik') {
            const { avgCost } = await deductStockFIFO(product, item.quantity);
            purchasePrice = avgCost;
            await product.save({ validateBeforeSave: false, session });

            await StockLog.create([{
              product: product._id, productCode: product.code, productName: product.name,
              type: 'keluar', quantity: item.quantity, notes: 'Terjual', createdBy: req.user._id
            }], { session });
          } else {
            purchasePrice = product.purchasePrice;
          }
          productData = product;
        } else {
          purchasePrice = item.purchasePrice || 0;
          // Untuk jasa, modal = 0, profit = sellPrice penuh
          if (item.type === 'jasa') {
            purchasePrice = 0;
          }
        }

        // Mode Grosir: untuk produk fisik, pakai hargaGrosir sebagai harga jual
        const itemType = productData?.type || item.type;
        const effectiveSellPrice = (isGrosir === true && itemType === 'fisik' && (productData?.hargaGrosir || item.hargaGrosir))
          ? (productData?.hargaGrosir || item.hargaGrosir)
          : item.sellPrice;

        const itemSubtotal = effectiveSellPrice * item.quantity;
        // Untuk tarik_tunai, profit = fee saja (bukan sellPrice - nominal tarik)
        const itemProfit = item.category === 'tarik_tunai'
          ? (effectiveSellPrice * item.quantity) + (item.cashback || 0)
          : itemSubtotal - (purchasePrice * item.quantity) + (item.cashback || 0) * item.quantity; // cashback per barang

        processedItems.push({
          product: productData?._id,
          productCode: productData?.code || item.productCode,
          productName: item.productName,
          category: productData?.category || item.category,
          type: productData?.type || item.type,
          quantity: item.quantity,
          sellPrice: effectiveSellPrice,
          purchasePrice,
          subtotal: itemSubtotal,
          profit: itemProfit,
          targetNumber: item.targetNumber,
          notes: item.notes,
          cashback: item.cashback || 0,

          // Simpan data saldo digital
          sumberDana: item.sumberDana || null,
          sumberDanaLabel: item.sumberDanaLabel || null,
          sumberDanaIcon: item.sumberDanaIcon || null,
          modalAmount: item.modalAmount || null,
          transferData: item.transferData || null,
          pointValue: productData?.pointValue || 0, // poin custom per produk
        });

        subtotal += itemSubtotal;
        totalProfit += itemProfit;
      }

      const discountAmt = discount || 0;
      const total = subtotal - discountAmt;
      const change = amountPaid && paymentMethod !== 'campuran' ? amountPaid - total : 0;
      const campuran = paymentMethod === 'campuran'
        ? await susunCampuran(req.body.campuran, total, req.cabangFilter || {}, session)
        : undefined;

      const cabangId = req.user.role === 'superadmin'
        ? (req.body.cabang || null)
        : (req.user.cabang?._id || req.user.cabang || null);

      // Model.create dengan session HARUS pakai array form
      const [tx] = await Transaction.create([{
        items: processedItems,
        customerName: customerName || 'Umum',
        customerPhone,
        customer: customerId,
        subtotal,
        discount: discountAmt,
        total,
        totalProfit: totalProfit - discountAmt, // potongan harga mengurangi laba
        paymentMethod: paymentMethod || 'cash',
        paymentStatus: paymentMethod === 'hutang' ? 'hutang' : 'lunas',
        amountPaid: campuran ? total : amountPaid,
        campuran,
        change: change > 0 ? change : 0,
        transferData: req.body.transferData || null,
        type: type || 'penjualan',
        isGrosir: isGrosir === true,
        cabang: cabangId,
        cashier: req.user._id,
        cashierName: req.user.name,
        notes
      }], { session }).catch(ulangiJikaInvoiceBentrok);
      transaction = tx;

      // Update customer data
      if (customerId) {
        await Customer.findOneAndUpdate({ _id: customerId, ...(req.cabangFilter || {}) }, {
          $inc: { totalTransactions: 1, totalSpent: total }
        }, { session });
      }

      // ── Update Kas Tunai untuk pembayaran cash ────────────────
      if (paymentMethod === 'cash') {
        const kasTunai = await Saldo.findOne(
          { akunId: { $regex: '^tunai' }, ...(req.cabangFilter || {}) },
          { _id: 1, saldo: 1 }
        ).session(session);
        if (kasTunai) {
          await ubahSaldo(kasTunai._id, {
            delta: total,
            type: 'masuk',
            amount: total,
            keterangan: `Transaksi tunai ${transaction.invoiceNumber}`,
            createdBy: req.user._id,
          }, session);
        }
      }

      if (campuran) {
        await catatCampuran(campuran, campuran, (label) => `Bayar campuran (${label}) ${transaction.invoiceNumber}`,
          req.cabangFilter || {}, req.user._id, session);
      }

      // ── Kurangi Kas Tunai untuk transaksi Tarik Tunai ─────────
      // Tarik tunai: kasir keluarkan uang tunai ke pelanggan → kas tunai BERKURANG sebesar nominal
      const tarikItems = transaction.items.filter(i => i.category === 'tarik_tunai');
      if (tarikItems.length > 0) {
        const kasTunai = await Saldo.findOne(
          { akunId: { $regex: '^tunai' }, ...(req.cabangFilter || {}) },
          { _id: 1, saldo: 1 }
        ).session(session);
        if (kasTunai) {
          for (const ti of tarikItems) {
            const nominal = ti.modalAmount || 0;
            if (nominal > 0) {
              await ubahSaldo(kasTunai._id, {
                delta: -nominal,
                type: 'keluar',
                amount: nominal,
                keterangan: `Tarik Tunai ${transaction.invoiceNumber} — kas keluar ke pelanggan`,
                createdBy: req.user._id,
              }, session);
            }
          }
        }
      }

      // Catat hutang jika pembayaran hutang
      if (paymentMethod === 'hutang') {
        await Finance.create([{
          type: 'piutang',
          category: 'Hutang Pelanggan',
          description: `Hutang dari transaksi ${transaction.invoiceNumber}`,
          amount: total,
          relatedParty: customerName,
          reference: transaction.invoiceNumber,
          createdBy: req.user._id,
          cabang: req.user.cabang?._id || req.user.cabang || null
        }], { session });
      }
    });

    // ── Post-commit: earn poin (di luar transaction — kegagalan tidak perlu rollback state utama) ──
    if (customerId && type !== 'hutang') {
      try {
        earnedPoints = await earnPointsAfterTransaction(
          customerId, transaction._id, transaction.items, req.user._id, req.cabangFilter
        );
      } catch (e) { /* skip jika gagal earn poin */ }
    }

    const io = req.app.get('io');
    io?.emit('newTransaction', { transaction });
    io?.emit('stockUpdated');

    const populated = await Transaction.findById(transaction._id).populate('customer', 'name phone');
    res.status(201).json({ success: true, data: populated, earnedPoints });
    if (transaction.minusSejak) kabariMinus({ _id: transaction._id }, req.user);
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  } finally {
    await session.endSession();
  }
};

// GET riwayat transaksi yang dibatalkan (admin/owner only)
exports.getVoidedTransactions = async (req, res) => {
  try {
    const { startDate, endDate, search, page = 1, limit = 20 } = req.query;
    let query = { isVoid: true, ...(req.cabangFilter || {}) };

    if (startDate || endDate) {
      query.voidAt = {};
      if (startDate) query.voidAt.$gte = awalHari(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.voidAt.$lte = end;
      }
    }
    if (search) query.$or = [
      { invoiceNumber: { $regex: search, $options: 'i' } },
      { customerName: { $regex: search, $options: 'i' } },
      { voidByName: { $regex: search, $options: 'i' } }
    ];

    const skip = (page - 1) * limit;
    const [transactions, total] = await Promise.all([
      Transaction.find(query)
        .sort('-voidAt')
        .skip(skip)
        .limit(Number(limit)), // utuh: rinciannya juga memakai isVoid, diskon, kembalian, dan akun tujuan
      Transaction.countDocuments(query)
    ]);

    res.json({ success: true, data: transactions, total, page: Number(page), pages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getTransactions = async (req, res) => {
  try {
    const { startDate, endDate, paymentMethod, type, search, page = 1, limit = 20, profitMinus, year, month } = req.query;
    let query = { isVoid: false, ...(req.cabangFilter || {}) };
    // FIXED: Filter transaksi profit minus (anomali)
    if (profitMinus === 'true' && req.izin.laba) query.totalProfit = { $lt: 0 };

    // Filter periode: year/month lebih spesifik, jadi kalau dikirim
    // mereka menang atas startDate/endDate. Kalau bukan angka valid, diabaikan.
    const yearNum  = Number.parseInt(year, 10);
    const monthNum = Number.parseInt(month, 10);
    const hasYear  = Number.isInteger(yearNum) && yearNum >= 1000 && yearNum <= 9999;
    const hasMonth = Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12;

    if (hasYear) {
      const startMonthIdx = hasMonth ? monthNum - 1 : 0;
      const endMonthIdx1  = hasMonth ? monthNum : 12; // "day 0 of next month" trick
      query.transactionDate = {
        $gte: new Date(yearNum, startMonthIdx, 1, 0, 0, 0, 0),
        $lte: new Date(yearNum, endMonthIdx1, 0, 23, 59, 59, 999),
      };
    } else if (startDate || endDate) {
      query.transactionDate = {};
      if (startDate) query.transactionDate.$gte = awalHari(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.transactionDate.$lte = end;
      }
    }
    if (paymentMethod) query.paymentMethod = paymentMethod;
    if (type) query.type = type;
    if (search) query.$or = [
      { invoiceNumber: { $regex: search, $options: 'i' } },
      { customerName: { $regex: search, $options: 'i' } }
    ];

    const skip = (page - 1) * limit;
    const [transactions, total] = await Promise.all([
      Transaction.find(query).sort('-transactionDate').skip(skip).limit(Number(limit)).populate('customer', 'name phone'),
      Transaction.countDocuments(query)
    ]);

    res.json({ success: true, data: transactions, total, page: Number(page), pages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET jumlah transaksi anomali hari ini (untuk widget dashboard)
exports.getAnomalyCount = async (req, res) => {
  try {
    if (!req.izin.laba) return res.json({ success: true, count: 0, data: [] });
    const start = new Date(); start.setHours(0,0,0,0);
    const end   = new Date(); end.setHours(23,59,59,999);
    const query = {
      isVoid: false,
      ...(req.cabangFilter || {}),
      transactionDate: { $gte: start, $lte: end },
      totalProfit: { $lt: 0 }
    };
    const count = await Transaction.countDocuments(query);
    const txs   = await Transaction.find(query).select('invoiceNumber totalProfit total transactionDate items').limit(10).sort('-transactionDate');
    res.json({ success: true, count, data: txs });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.getTransaction = async (req, res) => {
  try {
    const transaction = await Transaction.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).populate('customer cashier', 'name phone');
    if (!transaction) return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan' });
    res.json({ success: true, data: transaction });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.voidTransaction = async (req, res) => {
  const { voidReason } = req.body;

  // ── Izin membatalkan (di luar transaction) ──
  if (!req.izin.batal || req.user.role === 'karyawan') {
    try {
      const txCheck = await Transaction.findOne({ _id: req.params.id, isVoid: false, ...(req.cabangFilter || {}) });
      if (!txCheck) return res.status(400).json({ success: false, message: 'Transaksi tidak ditemukan atau sudah dibatalkan' });

      const alasan = cekIzinUbah(req, 'batal', txCheck.transactionDate);
      if (alasan) return tolak(res, alasan);
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  const dariServis = await Transaction.exists({ _id: req.params.id, servisRef: { $ne: null }, ...(req.cabangFilter || {}) }).catch(() => null);
  if (dariServis) return res.status(400).json({ success: false, message: PESAN_DARI_SERVIS });

  const session = await mongoose.startSession();
  let transaction;
  let raceConflict = false;

  try {
    await session.withTransaction(async () => {
      // Atomic check & lock — cegah double void race condition
      transaction = await Transaction.findOneAndUpdate(
        { _id: req.params.id, isVoid: false, ...(req.cabangFilter || {}) },
        { $set: { isVoid: true, voidReason, voidAt: new Date(), voidBy: req.user._id, voidByName: req.user.name } },
        { new: true, session }
      );
      if (!transaction) {
        raceConflict = true;
        return; // no-op → transaction commit (tidak ada perubahan yang terjadi)
      }

      for (const item of transaction.items) {

        // ── FISIK: kembalikan stok + stockBatch ──────────────
        if (item.type === 'fisik' && item.product) {
          const returnedPurchasePrice = item.purchasePrice || 0;
          await Product.findByIdAndUpdate(
            item.product,
            {
              $inc: { stock: item.quantity },
              $push: {
                stockBatches: {
                  quantity: item.quantity,
                  remainingQty: item.quantity,
                  purchasePrice: returnedPurchasePrice,
                  receivedDate: new Date(),
                  notes: `Retur void: ${voidReason}`
                }
              }
            },
            { session }
          );
          await StockLog.create([{
            product: item.product,
            productCode: item.productCode,
            productName: item.productName,
            type: 'masuk',
            quantity: item.quantity,
            notes: `Retur void: ${voidReason}`,
            createdBy: req.user._id
          }], { session });
        }

        // ── DIGITAL: kembalikan saldo ─────────────────────
        if (item.type === 'digital' && item.sumberDana) {

          if (item.category === 'tarik_tunai') {
            // Void tarik tunai:
            // → Kurangi saldo akun sumber (batalkan transfer masuk dari pelanggan)
            // → Tambah kas tunai kembali (uang balik ke kas)
            const nominalTarik = item.modalAmount || 0;

            if (nominalTarik > 0) {
              const akunSumber = await Saldo.findOne(
                { akunId: item.sumberDana, ...(req.cabangFilter||{}) },
                { _id: 1, saldo: 1 }
              ).session(session);
              if (akunSumber) {
                await ubahSaldo(akunSumber._id, {
                  delta: -nominalTarik,
                  type: 'keluar',
                  amount: nominalTarik,
                  keterangan: `VOID Tarik Tunai | ${transaction.invoiceNumber}`,
                  createdBy: req.user._id,
                }, session);
              }

              const kasTunai = await Saldo.findOne(
                { akunId: { $regex: '^tunai' }, ...(req.cabangFilter||{}) },
                { _id: 1, saldo: 1 }
              ).session(session);
              if (kasTunai) {
                await ubahSaldo(kasTunai._id, {
                  delta: nominalTarik,
                  type: 'masuk',
                  amount: nominalTarik,
                  keterangan: `VOID Tarik Tunai kembali | ${transaction.invoiceNumber}`,
                  createdBy: req.user._id,
                }, session);
              }
            }

          } else {
            // Void digital biasa (pulsa, kuota, ewallet, transfer, game, dll):
            // → Kembalikan modal ke saldo sumber
            // Kasir memotong modal dan menambah cashback per barang, jadi keduanya dikali jumlahnya
            const jumlah = item.quantity || 1;
            const modalKembali = (item.modalAmount || item.purchasePrice || 0) * jumlah;
            const cashbackKembali = (item.cashback || 0) * jumlah;

            if (modalKembali > 0) {
              const proj = { _id: 1, saldo: 1 };
              const akun = await Saldo.findOne({ akunId: item.sumberDana, ...cabangTransaksi(transaction, req) }, proj).session(session);
              if (akun) {
                // Kembalikan modal
                await ubahSaldo(akun._id, {
                  delta: modalKembali,
                  type: 'masuk',
                  amount: modalKembali,
                  keterangan: `VOID ${item.productName}${item.targetNumber ? ' → ' + item.targetNumber : ''} | ${transaction.invoiceNumber}`,
                  createdBy: req.user._id,
                }, session);
                // Kurangi cashback yang sudah diterima
                if (cashbackKembali > 0) {
                  await ubahSaldo(akun._id, {
                    delta: -cashbackKembali,
                    type: 'keluar',
                    amount: cashbackKembali,
                    keterangan: `VOID Cashback ${item.productName} | ${transaction.invoiceNumber}`,
                    createdBy: req.user._id,
                  }, session);
                }
              }
            }
          }
        }
      }

      // ── Kembalikan saldo akun jika pembayaran transfer / qris ──
      if (['transfer', 'qris'].includes(transaction.paymentMethod) && transaction.transferData?.akunId) {
        const labelMetode = transaction.paymentMethod === 'qris' ? 'QRIS' : 'Transfer';
        const proj = { _id: 1, saldo: 1 };
        const akunBank = await Saldo.findOne({ akunId: transaction.transferData.akunId, ...cabangTransaksi(transaction, req) }, proj).session(session);
        if (akunBank) {
          await ubahSaldo(akunBank._id, {
            delta: -transaction.total,
            type: 'keluar',
            amount: transaction.total,
            keterangan: `VOID ${labelMetode} | ${transaction.invoiceNumber}`,
            createdBy: req.user._id,
          }, session);
        }
      }
      if (transaction.paymentMethod === 'cash') {
        const proj = { _id: 1, saldo: 1 };
        const kasTunai = await Saldo.findOne({ akunId: { $regex: '^tunai' }, ...cabangTransaksi(transaction, req) }, proj).session(session);
        if (kasTunai) {
          await ubahSaldo(kasTunai._id, {
            delta: -transaction.total,
            type: 'keluar',
            amount: transaction.total,
            keterangan: `VOID Transaksi ${transaction.invoiceNumber}`,
            createdBy: req.user._id,
          }, session);
        }
      }

      if (transaction.paymentMethod === 'campuran' && transaction.campuran) {
        const { tunai, sisa } = transaction.campuran;
        await catatCampuran(transaction.campuran, { tunai: -tunai, sisa: -sisa }, (label) => `VOID ${label} | ${transaction.invoiceNumber}`,
          cabangTransaksi(transaction, req), req.user._id, session);
      }

      if (transaction.paymentMethod === 'hutang') {
        await batalkanPiutang(transaction, cabangTransaksi(transaction, req), req.user._id, session);
      }

      // ── Batalkan poin member jika ada ────────────────────────
      if (transaction.customer) {
        const PointLog = require('../models/PointLog');

        // Cari log poin yang berasal dari transaksi ini
        const earnLog = await PointLog.findOne({
          transaction: transaction._id,
          type: 'earn'
        }).session(session);

        // Kurangi totalTransactions dan totalSpent
        await Customer.findByIdAndUpdate(transaction.customer, {
          $inc: {
            totalTransactions: -1,
            totalSpent: -(transaction.total || 0)
          }
        }, { session });

        if (earnLog && earnLog.points > 0) {
          const customer = await Customer.findById(transaction.customer).session(session);
          if (customer) {
            // Kurangi poin sebesar yang pernah didapat
            const pointsToDeduct = Math.min(earnLog.points, customer.points);
            customer.points      -= pointsToDeduct;
            customer.totalPoints -= pointsToDeduct;
            await customer.save({ session });

            // Catat di PointLog
            await PointLog.create([{
              customer: transaction.customer,
              type: 'expire',
              points: -pointsToDeduct,
              description: `Poin dibatalkan karena void transaksi ${transaction.invoiceNumber}`,
              transaction: transaction._id,
              createdBy: req.user._id,
            }], { session });
          }
        }
      }
    });

    if (raceConflict) {
      return res.status(400).json({ success: false, message: 'Transaksi tidak ditemukan atau sudah dibatalkan' });
    }

    const io = req.app.get('io');
    io?.emit('saldoUpdated');

    res.json({ success: true, message: 'Transaksi dibatalkan & saldo dikembalikan' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  } finally {
    await session.endSession();
  }
};

exports.getTodaySummary = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const cabangQ = req.cabangFilter || {};
    const transactions = await Transaction.find({
      transactionDate: { $gte: today, $lt: tomorrow },
      isVoid: false,
      type: 'penjualan',
      ...cabangQ
    });

    const summary = {
      totalTransactions: transactions.length,
      totalItems: transactions.reduce((s, t) => s + (t.items?.length || 0), 0),
      totalRevenue: transactions.reduce((s, t) => s + t.total, 0),
      totalProfit: transactions.reduce((s, t) => s + t.totalProfit, 0),
      totalCost: transactions.reduce((s, t) => s + (t.total - t.totalProfit), 0)
    };

    res.json({ success: true, data: summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// GET transaksi per sumber dana
exports.getTransaksiPerSumber = async (req, res) => {
  try {
    const { akunId } = req.params;
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const cabangQ = req.cabangFilter || {};

    const query = {
      'items.sumberDana': akunId,
      isVoid: false,
      type: 'penjualan',
      ...cabangQ
    };

    const transactions = await Transaction.find(query)
      .sort({ transactionDate: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const result = transactions.map(tx => ({
      _id: tx._id,
      invoiceNumber: tx.invoiceNumber,
      transactionDate: tx.transactionDate,
      customerName: tx.customerName,
      cashierName: tx.cashierName,
      items: tx.items.filter(i => i.sumberDana === akunId)
    }));

    const total = await Transaction.countDocuments(query);

    res.json({ success: true, data: result, total, pages: Math.ceil(total / parseInt(limit)) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// PUT edit nominal item transaksi
exports.editItemTransaksi = async (req, res) => {
  try {
    const { transactionId, itemId } = req.params;
    const { sellPrice, purchasePrice, cashback } = req.body;

    const transaction = await Transaction.findOne({ _id: transactionId, ...(req.cabangFilter || {}) });
    if (!transaction) return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan' });
    if (transaction.isVoid) return res.status(400).json({ success: false, message: 'Transaksi ini sudah dibatalkan, tidak bisa diedit' });
    if (transaction.servisRef) return res.status(400).json({ success: false, message: PESAN_DARI_SERVIS });

    const alasan = cekIzinUbah(req, 'edit', transaction.transactionDate);
    if (alasan) return tolak(res, alasan);

    const itemIndex = transaction.items.findIndex(i => i._id.toString() === itemId);
    if (itemIndex === -1) return res.status(404).json({ success: false, message: 'Item tidak ditemukan' });

    const item = transaction.items[itemIndex];
    const oldSellPrice   = item.sellPrice || 0;
    const oldModalAmount = item.modalAmount || item.purchasePrice || 0;
    const oldCashback    = item.cashback || 0;

    const newSellPrice   = parseFloat(sellPrice)    || oldSellPrice;
    const newModalAmount = parseFloat(purchasePrice) || oldModalAmount;
    const newCashback    = parseFloat(cashback)      || 0;
    // Yang diedit adalah harga per barang, jadi perubahan saldonya dikali jumlah barang.
    // Nominal tarik tunai selalu untuk satu kali tarik.
    const jumlah = item.quantity || 1;

    const Saldo = require('../models/Saldo');

    // ── Update saldo sumber dana (modal berubah) ──────────
    if (item.sumberDana) {
      const proj = { _id: 1, saldo: 1 };
      const akun = await Saldo.findOne({ akunId: item.sumberDana, ...cabangTransaksi(transaction, req) }, proj);
      if (akun) {
        let totalSelisih = 0;

        if (item.category === 'tarik_tunai') {
          // Tarik tunai: nominal naik → saldo BERTAMBAH (customer bayar lebih)
          // nominal turun → saldo BERKURANG (customer bayar kurang)
          const selisihNominal  = newModalAmount - oldModalAmount;
          const selisihCashback = newCashback - oldCashback;
          totalSelisih = selisihNominal + selisihCashback;
        } else {
          // Transaksi biasa: modal naik → saldo BERKURANG
          const selisihModal    = (oldModalAmount - newModalAmount) * jumlah;
          const selisihCashback = (newCashback - oldCashback) * jumlah;
          totalSelisih = selisihModal + selisihCashback;
        }

        if (totalSelisih !== 0) {
          await ubahSaldo(akun._id, {
            delta: totalSelisih,
            type: totalSelisih >= 0 ? 'masuk' : 'keluar',
            amount: Math.abs(totalSelisih),
            keterangan: `Edit transaksi ${transaction.invoiceNumber} — penyesuaian modal/cashback`,
            createdBy: req.user._id,
          });
        }
      }
    }

    // ── Update kas tunai jika bayar cash (harga jual berubah) ──
    const selisihHargaJual = (newSellPrice - oldSellPrice) * jumlah;
    if (selisihHargaJual !== 0 && transaction.paymentMethod === 'cash') {
      const kasTunai = await Saldo.findOne(
        { akunId: { $regex: '^tunai' }, ...(req.cabangFilter||{}) },
        { _id: 1, saldo: 1 }
      );
      if (kasTunai) {
        await ubahSaldo(kasTunai._id, {
          delta: selisihHargaJual,
          type: selisihHargaJual >= 0 ? 'masuk' : 'keluar',
          amount: Math.abs(selisihHargaJual),
          keterangan: `Edit harga jual ${transaction.invoiceNumber} — penyesuaian kas tunai`,
          createdBy: req.user._id,
        });
      }
    }

    // ── Update kas tunai untuk tarik_tunai (nominal berubah) ─
    // Tarik tunai: kasir keluarkan uang tunai ke pelanggan → kas tunai BERKURANG
    // Kalau nominal berubah, selisihnya harus dikurangi dari kas tunai
    if (item.category === 'tarik_tunai') {
      const selisihNominal = newModalAmount - oldModalAmount;
      if (selisihNominal !== 0) {
        const kasTunai = await Saldo.findOne(
          { akunId: { $regex: '^tunai' }, ...(req.cabangFilter||{}) },
          { _id: 1, saldo: 1 }
        );
        if (kasTunai) {
          // FIXED: kurangi (kas keluar ke pelanggan)
          await ubahSaldo(kasTunai._id, {
            delta: -selisihNominal,
            type: selisihNominal >= 0 ? 'keluar' : 'masuk',
            amount: Math.abs(selisihNominal),
            keterangan: `Edit tarik tunai ${transaction.invoiceNumber} — penyesuaian kas`,
            createdBy: req.user._id,
          });
        }
      }
    }

    // ── Update saldo akun transfer/qris jika bayar transfer/qris ──
    if (selisihHargaJual !== 0 && ['transfer', 'qris'].includes(transaction.paymentMethod)) {
      // Cari akun tujuan dari mutasi saldo yang ada keterangan invoice ini
      const idAkun = await MutasiSaldo.distinct('saldo', { invoice: transaction.invoiceNumber });
      const allSaldos = await Saldo.find({ _id: { $in: idAkun } }, { _id: 1, akunId: 1 });
      for (const akun of allSaldos) {
        if (akun.akunId === 'tunai' || akun.akunId === item.sumberDana) continue;
        await ubahSaldo(akun._id, {
          delta: selisihHargaJual,
          type: selisihHargaJual >= 0 ? 'masuk' : 'keluar',
          amount: Math.abs(selisihHargaJual),
          keterangan: `Edit harga jual ${transaction.invoiceNumber} — penyesuaian saldo`,
          createdBy: req.user._id,
        });
      }
    }

    // ── Update item transaksi ─────────────────────────────
    transaction.items[itemIndex].sellPrice    = newSellPrice;
    transaction.items[itemIndex].subtotal     = newSellPrice * item.quantity;
    transaction.items[itemIndex].purchasePrice= newModalAmount;
    transaction.items[itemIndex].modalAmount  = newModalAmount;
    transaction.items[itemIndex].cashback     = newCashback;
    transaction.items[itemIndex].profit       = item.category === 'tarik_tunai'
      ? newSellPrice * jumlah + newCashback
      : (newSellPrice - newModalAmount + newCashback) * jumlah;

    // ── Recalculate total transaksi ───────────────────────
    const totalLama = transaction.total;
    const sudahMinus = Math.round(transaction.totalProfit) < 0;
    transaction.subtotal    = transaction.items.reduce((s, i) => s + i.subtotal, 0);
    transaction.total       = transaction.subtotal - (transaction.discount || 0);
    transaction.totalProfit = transaction.items.reduce((s, i) => s + (i.profit || 0), 0) - (transaction.discount || 0);

    // Bayar campuran: selisih harga masuk ke bagian tunai. Kalau turunnya melebihi
    // bagian tunai, sisanya mengurangi akun QRIS/transfer.
    if (transaction.paymentMethod === 'campuran' && transaction.campuran && transaction.total !== totalLama) {
      const { tunai, sisa } = transaction.campuran;
      const tunaiBaru = Math.max(0, tunai + transaction.total - totalLama);
      const sisaBaru  = transaction.total - tunaiBaru;
      await dalamTransaksi((session) => catatCampuran(transaction.campuran, { tunai: tunaiBaru - tunai, sisa: sisaBaru - sisa },
        (label) => `Edit harga jual ${transaction.invoiceNumber} — penyesuaian ${label}`, cabangTransaksi(transaction, req), req.user._id, session));
      transaction.campuran.tunai = tunaiBaru;
      transaction.campuran.sisa  = sisaBaru;
      transaction.amountPaid     = transaction.total;
    }

    if (transaction.paymentMethod === 'hutang' && transaction.total !== totalLama) {
      await dalamTransaksi((session) => sesuaikanPiutang(transaction, transaction.total - totalLama, cabangTransaksi(transaction, req), req.user._id, session));
    }

    await transaction.save({ validateBeforeSave: false });

    // ── Koreksi poin member jika ada customer ter-link ────
    if (transaction.customer) {
      try {
        const PointLog = require('../models/PointLog');
        const { Customer } = require('../models/index');

        // Cari log poin dari transaksi ini
        const existingLog = await PointLog.findOne({ transaction: transaction._id, type: 'earn' });
        if (existingLog) {
          const oldPoints = existingLog.points;

          // Dihitung dengan aturan yang sama seperti saat transaksi dibuat
          const settings = await require('../models/index').Settings.findOne(req.cabangFilter || {});
          const pointPer = settings?.pointSettings?.pointPerRupiah || 50;
          const newPoints = hitungPoin(transaction.items, pointPer);

          const selisihPoin = newPoints - oldPoints;
          if (selisihPoin !== 0) {
            // Update log poin
            existingLog.points = newPoints;
            existingLog.description = `Poin transaksi ${transaction.invoiceNumber} (dikoreksi)`;
            await existingLog.save();

            // Update saldo poin customer
            await Customer.findByIdAndUpdate(transaction.customer, {
              $inc: { points: selisihPoin, totalPoints: selisihPoin }
            });
          }
        }
      } catch(e) { console.error('Gagal koreksi poin:', e.message); }
    }

    res.json({ success: true, data: transaction, message: 'Transaksi berhasil diupdate' });
    if (!sudahMinus && transaction.minusSejak) kabariMinus({ _id: transaction._id }, req.user);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
// GET daftar hutang pelanggan (belum lunas)
exports.getHutangPelanggan = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const { status } = req.query; // 'hutang' atau 'lunas' atau kosong = semua
    const query = {
      paymentMethod: 'hutang',
      isVoid: false,
      ...cabangQ,
      ...(status ? { paymentStatus: status } : {})
    };
    const data = await Transaction.find(query)
      .sort('-transactionDate')
      .select('invoiceNumber transactionDate customerName total paymentStatus paidAt paidBy isGrosir items');
    res.json({ success: true, data });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST bayar hutang pelanggan
exports.bayarHutang = async (req, res) => {
  const { Finance } = require('../models/index');
  const { metode = 'cash', akunId } = req.body; // metode: cash | transfer | qris
  const cabangQ = req.cabangFilter || {};

  // Validasi metode & akun tujuan SEBELUM mengubah state apapun
  if (!['cash', 'transfer', 'qris'].includes(metode)) {
    return res.status(400).json({ success: false, message: 'Metode pembayaran tidak valid' });
  }
  if ((metode === 'transfer' || metode === 'qris') && !akunId) {
    return res.status(400).json({ success: false, message: 'Akun tujuan wajib dipilih untuk pembayaran transfer/QRIS' });
  }

  const session = await mongoose.startSession();
  let invoiceNumber;
  let sudahLunas = false;
  try {
    await session.withTransaction(async () => {
      const transaction = await Transaction.findOne({ _id: req.params.id, ...cabangQ }).session(session);
      if (!transaction) throw { status: 404, message: 'Transaksi tidak ditemukan' };
      if (transaction.paymentStatus === 'lunas') throw { status: 400, message: 'Hutang sudah lunas' };
      if (transaction.isVoid) throw { status: 400, message: 'Transaksi sudah dibatalkan' };

      // Dulu pelunasan lewat catatan Keuangan tidak menandai penjualannya. Uangnya sudah masuk
      // saat itu, jadi di sini cukup statusnya yang dibetulkan, saldo tidak ditambah lagi.
      const piutang = await cariPiutang(transaction, cabangQ, session);
      sudahLunas = !!piutang?.isPaid;
      if (sudahLunas) {
        transaction.paymentStatus = 'lunas';
        transaction.paidAt        = piutang.paidDate || new Date();
        await transaction.save({ validateBeforeSave: false, session });
        return;
      }

      // Cari akun tujuan; wajib ada — jangan biarkan fail-silent
      // Projection: _id, saldo, akunId, namaAkun (dipakai untuk update record piutang di bawah).
      const proj = { _id: 1, saldo: 1, akunId: 1, namaAkun: 1 };
      const akun = metode === 'cash'
        ? await Saldo.findOne({ akunId: { $regex: '^tunai' }, ...cabangQ }, proj).session(session)
        : await Saldo.findOne({ akunId, ...cabangQ }, proj).session(session);
      if (!akun) {
        throw { status: 400, message: metode === 'cash' ? 'Akun Kas Tunai tidak ditemukan' : 'Akun tujuan tidak ditemukan' };
      }

      // Update status hutang + catat metode bayar
      transaction.paymentStatus  = 'lunas';
      transaction.paidAt         = new Date();
      transaction.paidBy         = req.user._id;
      transaction.paidWithMetode = metode;
      await transaction.save({ validateBeforeSave: false, session });

      // Tambah saldo + catat mutasi
      const label = metode === 'cash' ? 'Tunai' : metode === 'qris' ? 'QRIS' : 'Transfer';
      await ubahSaldo(akun._id, {
        delta: transaction.total,
        type: 'masuk',
        amount: transaction.total,
        keterangan: `Bayar Hutang (${label}) ${transaction.invoiceNumber} - ${transaction.customerName}`,
        refTransaksi: transaction.invoiceNumber,
        createdBy: req.user._id,
      }, session);

      // Update record piutang: catat akun tujuan supaya rollback saat delete/edit akurat
      await Finance.findOneAndUpdate(
        piutang ? { _id: piutang._id } : { description: { $regex: transaction.invoiceNumber }, type: 'piutang', ...cabangQ },
        { isPaid: true, amount: transaction.total, sumberDana: akun.akunId, sumberDanaName: akun.namaAkun, paidDate: new Date() },
        { session }
      );

      invoiceNumber = transaction.invoiceNumber;
    });

    const io = req.app.get('io');
    io?.emit('saldoUpdated');

    if (sudahLunas) return res.json({ success: true, sudahLunas: true, message: 'Hutang ini sudah pernah dilunasi di Keuangan. Statusnya dibetulkan, saldo tidak ditambah lagi.' });
    res.json({ success: true, message: `Hutang ${invoiceNumber} berhasil dilunasi` });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ success: false, message: err.message });
    res.status(500).json({ success: false, message: err.message });
  } finally {
    await session.endSession();
  }
};
