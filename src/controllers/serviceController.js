const { awalHari } = require('../utils/waktu');
const mongoose           = require('mongoose');
const ServiceTransaction = require('../models/ServiceTransaction');
const ServiceFinance     = require('../models/ServiceFinance');
const ServiceClosing     = require('../models/ServiceClosing');
const SparePartStock     = require('../models/SparePartStock');
const SparePartLog       = require('../models/SparePartLog');
const { Customer, Settings } = require('../models/index');
const { ulangiJikaInvoiceBentrok } = require('../utils/nomorKembar');
const { dalamTransaksi } = require('../utils/saldo');
const { selaraskanServis, catatKeuangan, ubahKeuangan, hapusKeuangan } = require('../utils/servisRetail');
const { kabariMinus } = require('../utils/notifMinus');

// Cara bayar hanya diterapkan pada uang yang digabung ke retail; kolomnya diisi server.
const pisahBayar = ({ paymentMethod, akunId, akunBayar, digabung, ...isi }) => ({
  isi, bayar: paymentMethod === undefined ? undefined : { metode: paymentMethod, akunId },
});
const PESAN_OTOMATIS = 'Catatan ini dibuat otomatis dari servisnya. Ubah atau batalkan di Transaksi Servis.';

// ─── Status label ─────────────────────────────────────────────────────────
const STATUS_LABEL = {
  antrian: 'Antrian', proses: 'Proses', selesai: 'Selesai',
  diambil: 'Diambil', batal: 'Batal'
};

// ══════════════════════════════════════════════════════════════════════════
// TRANSAKSI SERVIS
// ══════════════════════════════════════════════════════════════════════════

// GET /api/service — list semua transaksi servis
exports.getAll = async (req, res) => {
  try {
    const { status, search, startDate, endDate, limit = 50, page = 1 } = req.query;
    const cabangQ = req.cabangFilter || {};
    const query = { isVoid: { $ne: true }, ...cabangQ };

    // Auto filter: bulan berjalan + transaksi lama yang baru selesai bulan ini + transaksi aktif bulan sebelumnya
    if (!startDate && !endDate) {
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      const endOfMonth   = new Date(now.getFullYear(), now.getMonth()+1, 0, 23, 59, 59, 999);
      query.$and = [{
        $or: [
          { receivedAt: { $gte: startOfMonth, $lte: endOfMonth } },
          { completedAt: { $gte: startOfMonth, $lte: endOfMonth } },
          { status: { $nin: ['diambil', 'batal'] }, receivedAt: { $lt: startOfMonth } }
        ]
      }];
    }

    if (status) query.status = status;
    if (search) {
      query.$or = [
        { customerName:  new RegExp(search, 'i') },
        { customerPhone: new RegExp(search, 'i') },
        { deviceBrand:   new RegExp(search, 'i') },
        { deviceModel:   new RegExp(search, 'i') },
        { invoiceNumber: new RegExp(search, 'i') },
        { complaint:     new RegExp(search, 'i') },
      ];
    }
    if (startDate || endDate) {
      query.receivedAt = {};
      if (startDate) query.receivedAt.$gte = awalHari(startDate);
      if (endDate)   { const e = new Date(endDate); e.setHours(23,59,59); query.receivedAt.$lte = e; }
    }

    const skip  = (parseInt(page) - 1) * parseInt(limit);
    const total = await ServiceTransaction.countDocuments(query);
    const data  = await ServiceTransaction.find(query)
      .sort({ receivedAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .populate('createdBy', 'name');

    res.json({ success: true, data, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET /api/service/:id
exports.getOne = async (req, res) => {
  try {
    const doc = await ServiceTransaction.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).populate('createdBy', 'name');
    if (!doc) return res.status(404).json({ success: false, message: 'Tidak ditemukan' });
    res.json({ success: true, data: doc });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST /api/service — buat transaksi servis baru
exports.create = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const cabangId = req.user.role === 'superadmin' ? (req.body.cabang || null) : (req.user.cabang?._id || req.user.cabang || null);
    let saved;

    await session.withTransaction(async () => {
      const { isi, bayar } = pisahBayar(req.body);
      const doc = new ServiceTransaction({ ...isi, createdBy: req.user._id, cabang: cabangId });
      // Servis yang langsung diambil saat dicatat: uangnya juga langsung masuk Kas Tunai.
      const gabung = !!req.fitur.servisGabung && !!cabangId;
      if (gabung && doc.status === 'diambil') Object.assign(doc, { isPaid: true, paidAt: new Date(), completedAt: new Date() });

      const items = Array.isArray(req.body.sparepartItems) ? req.body.sparepartItems : [];
      const logTrail = [];
      for (const item of items) {
        if (item.source !== 'stok') continue;
        if (!item.sparepartId) throw new Error('sparepartId wajib untuk item dari stok');

        const sp = await SparePartStock.findById(item.sparepartId).session(session);
        if (!sp) throw new Error(`Sparepart tidak ditemukan`);
        if (cabangId && String(sp.cabang) !== String(cabangId)) {
          throw new Error(`Sparepart ${sp.nama} bukan milik cabang ini`);
        }
        if ((sp.stok || 0) < item.qty) {
          throw new Error(`Stok sparepart ${sp.nama} tidak mencukupi (tersedia ${sp.stok})`);
        }
        const stokSebelum = sp.stok;
        sp.stok = stokSebelum - item.qty;
        await sp.save({ session });

        logTrail.push({
          sparepart: sp._id,
          cabang: sp.cabang,
          jumlah: item.qty,
          hargaBeli: Number(item.hargaBeli) || 0,
          stokSebelum,
          stokSesudah: sp.stok,
        });
      }

      await doc.save({ session }).catch(ulangiJikaInvoiceBentrok);

      if (logTrail.length > 0) {
        await SparePartLog.create(
          logTrail.map(t => ({
            ...t,
            jenis: 'keluar',
            keterangan: `Servis ${doc.invoiceNumber}`,
            serviceTransaction: doc._id,
            createdBy: req.user._id,
          })),
          { session }
        );
      }

      if (gabung) await selaraskanServis(doc, { gabung, baru: true, bayar, user: req.user }, session);

      saved = doc;
    });

    res.status(201).json({ success: true, data: saved });
    if (saved.partsCost > saved.totalCost) kabariMinus({ servisRef: saved._id }, req.user);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  } finally {
    session.endSession();
  }
};

// PUT /api/service/:id — update (termasuk ganti status)
exports.update = async (req, res) => {
  const mulai = new Date();
  const session = await mongoose.startSession();
  try {
    let doc;
    // Status, poin, dan uangnya disimpan bersama: kalau satu gagal, semuanya batal.
    await session.withTransaction(async () => {
      doc = await ServiceTransaction.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
      if (!doc) return;

      // servis tidak boleh dipindah ke cabang lain; poinMember hanya diisi server
      const { cabang, poinMember, ...badan } = req.body;
      const { isi, bayar } = pisahBayar(badan);

      // Jika status berubah jadi 'diambil' dan belum dibayar → otomatis lunas
      const { status, isPaid } = isi;
      if (status === 'diambil' && !doc.isPaid) {
        isi.isPaid = true;
        isi.paidAt = new Date();
      }
      if (isPaid && !doc.isPaid) {
        isi.paidAt = new Date();
      }

      // Tracking tanggal selesai (diambil/batal). Hanya saat status benar-benar transisi.
      if (status !== undefined && status !== doc.status) {
        isi.completedAt = (status === 'diambil' || status === 'batal') ? new Date() : null;
      }

      // Status mundur dari 'diambil' → reset status bayar
      if (doc.status === 'diambil' && status !== undefined && status !== 'diambil') {
        isi.isPaid = false;
        isi.paidAt = null;
      }

      const wasNotDiambil = doc.status !== 'diambil';
      const belumDibayar = wasNotDiambil || !doc.isPaid || !(doc.totalCost > 0);
      // Simpan nilai lama untuk hitung poin yang dulu diberikan saat 'diambil'
      const prevTotalCost  = doc.totalCost;
      const prevCustomerId = doc.customerId;
      Object.assign(doc, isi);
      await doc.save({ session });

      // Beri poin ke member jika status baru jadi 'diambil' dan ada customerId
      if (status === 'diambil' && wasNotDiambil && doc.customerId) {
        const settings   = await Settings.findOne({ cabang: doc.cabang }).session(session);
        const pointPer   = settings?.pointSettings?.pointPerRupiah || 50;
        const earnPoints = req.fitur.poin ? Math.floor(doc.totalCost / pointPer) : 0;
        if (earnPoints > 0) {
          await Customer.findByIdAndUpdate(doc.customerId, {
            $inc: { points: earnPoints, totalPoints: earnPoints }
          }, { session });
        }
        // Dicatat supaya yang ditarik kembali nanti sama dengan yang diberikan
        await ServiceTransaction.updateOne({ _id: doc._id }, { $set: { poinMember: earnPoints } }, { session });
      }

      await selaraskanServis(doc, { gabung: req.fitur.servisGabung, baru: belumDibayar, bayar, user: req.user }, session);

      // Auto-create ServiceFinance pemasukan saat status jadi 'diambil' (baru transisi)
      if (status === 'diambil' && wasNotDiambil && doc.totalCost > 0 && !req.fitur.servisGabung) {
        const existing = await ServiceFinance.findOne({
          serviceTransactionRef: doc._id,
          type: 'pemasukan',
          isAuto: true,
        }).session(session);
        if (!existing) {
          await ServiceFinance.create([{
            type: 'pemasukan',
            amount: doc.totalCost,
            description: `${doc.invoiceNumber} - ${doc.customerName || 'Pelanggan'}`,
            category: 'servis',
            date: doc.paidAt || new Date(),
            createdBy: req.user._id,
            cabang: doc.cabang,
            isAuto: true,
            serviceTransactionRef: doc._id,
          }], { session });
        }
      }

      // Hapus pemasukan auto saat status mundur dari 'diambil' ke status lain
      if (!wasNotDiambil && status !== undefined && status !== 'diambil') {
        await ServiceFinance.deleteMany({ serviceTransactionRef: doc._id, isAuto: true }).session(session);

        // Tarik kembali poin member yang diberikan saat 'diambil'
        if (prevCustomerId) {
          const settings   = await Settings.findOne({ cabang: doc.cabang }).session(session);
          const pointPer   = settings?.pointSettings?.pointPerRupiah || 50;
          const earnPoints = doc.poinMember ?? Math.floor(prevTotalCost / pointPer);
          if (earnPoints > 0) {
            await Customer.findByIdAndUpdate(prevCustomerId, {
              $inc: { points: -earnPoints, totalPoints: -earnPoints }
            }, { session });
          }
        }
      }
    });

    if (!doc) return res.status(404).json({ success: false, message: 'Tidak ditemukan' });
    req.app.get('io')?.emit('saldoUpdated');
    res.json({ success: true, data: doc });
    // `mulai`: hanya kalau baru menjadi minus oleh perubahan ini, supaya tidak dikabarkan berulang.
    if (doc.partsCost > doc.totalCost) kabariMinus({ servisRef: doc._id, minusSejak: { $gte: mulai } }, req.user);
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  } finally {
    session.endSession();
  }
};

// DELETE /api/service/:id — void (admin only)
exports.voidService = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    let notFound = false;

    await session.withTransaction(async () => {
      const doc = await ServiceTransaction.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
      if (!doc) { notFound = true; return; }

      // Cabut poin member jika transaksi sudah diambil & ada customerId
      if (doc.status === 'diambil' && doc.customerId) {
        try {
          const settings   = await Settings.findOne({ cabang: doc.cabang }).session(session);
          const pointPer   = settings?.pointSettings?.pointPerRupiah || 50;
          const earnPoints = doc.poinMember ?? Math.floor(doc.totalCost / pointPer);
          if (earnPoints > 0) {
            await Customer.findByIdAndUpdate(doc.customerId, {
              $inc: { points: -earnPoints, totalPoints: -earnPoints }
            }, { session });
          }
        } catch(e) { console.error('Gagal cabut poin service:', e.message); }
      }

      // Restore stok sparepart yang sumbernya dari stok
      const items = Array.isArray(doc.sparepartItems) ? doc.sparepartItems : [];
      const logEntries = [];
      for (const item of items) {
        if (item.source !== 'stok' || !item.sparepartId) continue;
        const sp = await SparePartStock.findById(item.sparepartId).session(session);
        if (sp) {
          const stokSebelum = sp.stok || 0;
          sp.stok = stokSebelum + item.qty;
          await sp.save({ session });

          logEntries.push({
            sparepart: sp._id,
            cabang: sp.cabang,
            jenis: 'masuk',
            jumlah: item.qty,
            hargaBeli: 0,
            stokSebelum,
            stokSesudah: sp.stok,
            keterangan: `Void servis ${doc.invoiceNumber}`,
            serviceTransaction: doc._id,
            createdBy: req.user._id,
          });
        }
      }

      if (logEntries.length > 0) {
        await SparePartLog.create(logEntries, { session });
      }

      // Pemasukan otomatis dari servis ini ikut ditarik, sama seperti saat statusnya mundur.
      await ServiceFinance.deleteMany({ serviceTransactionRef: doc._id, isAuto: true }).session(session);

      doc.isVoid = true;
      await doc.save({ session });
      await selaraskanServis(doc, { user: req.user }, session);
    });

    if (notFound) return res.status(404).json({ success: false, message: 'Tidak ditemukan' });
    res.json({ success: true, message: 'Transaksi dibatalkan' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  } finally {
    session.endSession();
  }
};

// ══════════════════════════════════════════════════════════════════════════
// KEUANGAN SERVIS
// ══════════════════════════════════════════════════════════════════════════

// GET /api/service/finance — list catatan keuangan servis
exports.getFinance = async (req, res) => {
  try {
    const { type, startDate, endDate } = req.query;
    const cabangQ = req.cabangFilter || {};
    const query = { ...cabangQ };
    if (type) query.type = type;
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = awalHari(startDate);
      if (endDate)   { const e = new Date(endDate); e.setHours(23,59,59); query.date.$lte = e; }
    } else {
      const now = new Date();
      query.date = {
        $gte: new Date(now.getFullYear(), now.getMonth(), 1),
        $lte: new Date(now.getFullYear(), now.getMonth()+1, 0, 23, 59, 59, 999)
      };
    }
    const data = await ServiceFinance.find(query).sort({ createdAt: -1 }).populate('createdBy', 'name');
    res.json({ success: true, data });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// Menjalankan perubahan catatan dan uangnya bersama, lalu mengirim jawabannya.
const simpanKeuangan = async (req, res, kerja, jawab) => {
  try {
    const doc = await dalamTransaksi(kerja);
    if (!doc) return res.status(404).json({ success: false, message: 'Tidak ditemukan' });
    if (doc.digabung) req.app.get('io')?.emit('saldoUpdated');
    return jawab(doc);
  } catch (err) { return res.status(err.status || 500).json({ success: false, message: err.message }); }
};
// Kolom yang diisi server, dan cabang: catatan tidak boleh dipindah ke cabang lain.
const isiCatatan = ({ cabang, digabung, isAuto, serviceTransactionRef, ...isi }) => isi;

// POST /api/service/finance
exports.createFinance = (req, res) => {
  const cabangId = req.user.role === 'superadmin' ? (req.body.cabang || null) : (req.user.cabang?._id || req.user.cabang || null);
  const digabung = !!req.fitur.servisGabung && !!cabangId;
  return simpanKeuangan(req, res, async (session) => {
    const doc = new ServiceFinance({ ...isiCatatan(req.body), createdBy: req.user._id, cabang: cabangId, digabung });
    await doc.save({ session });
    if (digabung) await catatKeuangan(doc, req.user, session);
    return doc;
  }, (doc) => res.status(201).json({ success: true, data: doc }));
};

// PUT /api/service/finance/:id
exports.updateFinance = (req, res) => simpanKeuangan(req, res, async (session) => {
  const doc = await ServiceFinance.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
  if (!doc) return null;
  if (doc.digabung && doc.isAuto) throw Object.assign(new Error(PESAN_OTOMATIS), { status: 400 });
  const lama = { type: doc.type, amount: doc.amount };
  doc.set(isiCatatan(req.body));
  await doc.save({ session });
  if (doc.digabung) await ubahKeuangan(lama, doc, req.user, session);
  return doc;
}, (doc) => res.json({ success: true, data: doc }));

// DELETE /api/service/finance/:id
exports.deleteFinance = (req, res) => simpanKeuangan(req, res, async (session) => {
  const doc = await ServiceFinance.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).session(session);
  if (!doc) return null;
  if (doc.digabung && doc.isAuto) throw Object.assign(new Error(PESAN_OTOMATIS), { status: 400 });
  await doc.deleteOne({ session });
  if (doc.digabung) await hapusKeuangan(doc, req.user, session);
  return doc;
}, () => res.json({ success: true, message: 'Dihapus' }));

// GET /api/service/summary — ringkasan keuangan servis
exports.getSummary = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const now = new Date();
    const dateQ = {};
    // Default filter bulan ini jika tidak ada parameter tanggal
    if (startDate) dateQ.$gte = awalHari(startDate);
    else dateQ.$gte = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    if (endDate) { const e = new Date(endDate); e.setHours(23,59,59); dateQ.$lte = e; }
    else dateQ.$lte = new Date(now.getFullYear(), now.getMonth()+1, 0, 23, 59, 59, 999);

    const cabangQ = req.cabangFilter || {};
    const txQuery = { isVoid: { $ne: true }, isPaid: true, isArchived: { $ne: true }, ...cabangQ };
    if (Object.keys(dateQ).length) txQuery.paidAt = dateQ;

    const finQuery = { isArchived: { $ne: true }, ...cabangQ };
    if (Object.keys(dateQ).length) finQuery.date = dateQ;

    const [txs, expenses, incomes, statusCount] = await Promise.all([
      ServiceTransaction.find(txQuery),
      ServiceFinance.aggregate([
        { $match: { ...finQuery, type: 'pengeluaran' } },
        { $group: { _id: null, total: { $sum: '$amount' }, digabung: { $sum: { $cond: ['$digabung', '$amount', 0] } } } }
      ]),
      ServiceFinance.aggregate([
        { $match: { ...finQuery, type: 'pemasukan' } },
        { $group: { _id: null, total: { $sum: '$amount' }, digabung: { $sum: { $cond: ['$digabung', '$amount', 0] } } } }
      ]),
      ServiceTransaction.aggregate([
        { $match: { isVoid: { $ne: true }, isArchived: { $ne: true }, ...cabangQ, $or: [{ receivedAt: dateQ }, { completedAt: dateQ }, { status: { $nin: ['diambil','batal'] }, receivedAt: { $lt: dateQ.$gte } }] } },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
    ]);

    const omset        = txs.reduce((s, t) => s + t.totalCost, 0);
    const labaKotor    = txs.reduce((s, t) => s + t.profit, 0);
    const totalExpense = expenses[0]?.total || 0;
    const totalIncome  = incomes[0]?.total  || 0;
    // Kas Tunai = semua pemasukan ServiceFinance (auto + manual) - pengeluaran
    // Yang digabung ke retail sudah ada di Kas Tunai cabang, jadi tidak dihitung lagi di sini.
    const masukRetail  = incomes[0]?.digabung  || 0;
    const keluarRetail = expenses[0]?.digabung || 0;
    const kasTunai     = (totalIncome - masukRetail) - (totalExpense - keluarRetail);
    // Laba Bersih = omset - pengeluaran (pemasukan tidak ikut laba)
    const labaBersih   = omset - totalExpense;

    const statusMap = {};
    statusCount.forEach(s => { statusMap[s._id] = s.count; });

    res.json({
      success: true,
      data: {
        omset: kasTunai,       // Kas Tunai = pemasukan ServiceFinance - pengeluaran
        omsetMurni: omset,     // Omset murni dari transaksi saja
        digabung: masukRetail - keluarRetail, // yang masuk Kas Tunai retail
        labaKotor, totalExpense, totalIncome, labaBersih,
        jumlahTx: txs.length,
        statusCount: {
          antrian: statusMap.antrian || 0,
          proses:  statusMap.proses  || 0,
          selesai: statusMap.selesai || 0,
          diambil: statusMap.diambil || 0,
          batal:   statusMap.batal   || 0,
        }
      }
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};


// ══════════════════════════════════════════════════════════════════════════
// CLOSING SERVICE
// ══════════════════════════════════════════════════════════════════════════

// GET /api/service/closing/preview — ringkasan bulan ini sebelum closing
exports.getClosingPreview = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const now     = new Date();
    // Support pilih bulan/tahun manual via query param
    const bulan   = parseInt(req.query.bulan)  || now.getMonth() + 1;
    const tahun   = parseInt(req.query.tahun)  || now.getFullYear();
    const TZ_OFFSET = 7 * 60 * 60 * 1000;
    const start   = new Date(Date.UTC(tahun, bulan - 1, 1) - TZ_OFFSET);
    const end     = new Date(Date.UTC(tahun, bulan, 1) - TZ_OFFSET - 1);

    // Cek apakah bulan ini sudah pernah di-closing
    const existing = await ServiceClosing.findOne({ bulan, tahun, ...cabangQ });
    if (existing) return res.status(400).json({ success: false, message: `Bulan ini sudah pernah di-closing pada ${new Date(existing.createdAt).toLocaleDateString('id-ID')}` });

    const txs = await ServiceTransaction.find({
      isVoid: { $ne: true },
      receivedAt: { $gte: start, $lte: end },
      ...cabangQ
    });

    const paidTxs    = txs.filter(t => t.isPaid);
    const omsetMurni = paidTxs.reduce((s, t) => s + t.totalCost, 0);
    const labaKotor  = paidTxs.reduce((s, t) => s + t.profit, 0);

    const fins = await ServiceFinance.find({ date: { $gte: start, $lte: end }, ...cabangQ });
    const totalExpense = fins.filter(f => f.type === 'pengeluaran').reduce((s, f) => s + f.amount, 0);
    const labaBersih   = labaKotor - totalExpense;

    const BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

    res.json({
      success: true,
      data: {
        bulan, tahun, label: `${BULAN[bulan]} ${tahun}`,
        jumlahTx: txs.length, jumlahPaid: paidTxs.length,
        omsetMurni, labaKotor, totalExpense, labaBersih,
        statusCount: {
          antrian: txs.filter(t => t.status === 'antrian').length,
          proses:  txs.filter(t => t.status === 'proses').length,
          selesai: txs.filter(t => t.status === 'selesai').length,
          diambil: txs.filter(t => t.status === 'diambil').length,
          batal:   txs.filter(t => t.status === 'batal').length,
        }
      }
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST /api/service/closing — eksekusi closing bulan ini
exports.doClosing = async (req, res) => {
  try {
    const cabangQ  = req.cabangFilter || {};
    const cabangId = req.user.cabang?._id || req.user.cabang || null;
    const now      = new Date();
    // Support pilih bulan/tahun manual via body
    const bulan    = parseInt(req.body.bulan)  || now.getMonth() + 1;
    const tahun    = parseInt(req.body.tahun)  || now.getFullYear();
    const TZ_OFFSET = 7 * 60 * 60 * 1000;
    const start    = new Date(Date.UTC(tahun, bulan - 1, 1) - TZ_OFFSET);
    const end      = new Date(Date.UTC(tahun, bulan, 1) - TZ_OFFSET - 1);

    // Cek duplikat closing
    const existing = await ServiceClosing.findOne({ bulan, tahun, ...cabangQ });
    if (existing) return res.status(400).json({ success: false, message: 'Bulan ini sudah pernah di-closing' });

    const txs     = await ServiceTransaction.find({ isVoid: { $ne: true }, receivedAt: { $gte: start, $lte: end }, ...cabangQ });
    const paidTxs = txs.filter(t => t.isPaid);
    const fins    = await ServiceFinance.find({ date: { $gte: start, $lte: end }, ...cabangQ });

    const omsetMurni   = paidTxs.reduce((s, t) => s + t.totalCost, 0);
    const labaKotor    = paidTxs.reduce((s, t) => s + t.profit, 0);
    const totalExpense = fins.filter(f => f.type === 'pengeluaran').reduce((s, f) => s + f.amount, 0);
    const labaBersih   = labaKotor - totalExpense;

    const BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

    // Simpan arsip closing
    const closing = new ServiceClosing({
      bulan, tahun, label: `${BULAN[bulan]} ${tahun}`,
      jumlahTx: txs.length, omsetMurni, labaKotor, totalExpense, labaBersih,
      transactionIds: txs.map(t => t._id),
      closedBy: req.user._id,
      cabang: cabangId,
    });
    await closing.save();

    // Tandai transaksi sebagai archived
    await ServiceTransaction.updateMany(
      { _id: { $in: txs.map(t => t._id) } },
      { $set: { isArchived: true } }
    );

    // Tandai keuangan service bulan ini sebagai archived
    await ServiceFinance.updateMany(
      { date: { $gte: start, $lte: end }, ...cabangQ },
      { $set: { isArchived: true } }
    );

    res.json({ success: true, message: `Closing ${BULAN[bulan]} ${tahun} berhasil`, data: closing });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET /api/service/closing — list histori closing
exports.getClosingList = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const list = await ServiceClosing.find(cabangQ)
      .sort({ tahun: -1, bulan: -1 })
      .populate('closedBy', 'name')
      .select('-transactionIds');
    res.json({ success: true, data: list });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET /api/service/closing/:id — detail arsip transaksi bulan tertentu
exports.getClosingDetail = async (req, res) => {
  try {
    const closing = await ServiceClosing.findOne({ _id: req.params.id, ...(req.cabangFilter || {}) }).populate('closedBy', 'name');
    if (!closing) return res.status(404).json({ success: false, message: 'Tidak ditemukan' });
    const txs = await ServiceTransaction.find({ _id: { $in: closing.transactionIds } })
      .populate('createdBy', 'name').sort({ receivedAt: -1 });
    res.json({ success: true, data: { closing, transactions: txs } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// ══════════════════════════════════════════════════════════════════════════
// ARSIP SERVICE — otomatis per bulan
// ══════════════════════════════════════════════════════════════════════════

// GET /api/service/arsip — list bulan yang ada arsipnya
exports.getArsipList = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const now     = new Date();
    const TZ_OFFSET = 7 * 60 * 60 * 1000;
    const bulanIni = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1) - TZ_OFFSET);

    // Aggregate transaksi per bulan (berdasarkan completedAt, bulan selain bulan berjalan)
    const result = await ServiceTransaction.aggregate([
      { $match: { isVoid: { $ne: true }, status: { $in: ['diambil', 'batal'] }, completedAt: { $lt: bulanIni, $ne: null }, ...cabangQ } },
      { $group: {
        _id: { tahun: { $year: { date: '$completedAt', timezone: 'Asia/Jakarta' } }, bulan: { $month: { date: '$completedAt', timezone: 'Asia/Jakarta' } } },
        jumlahTx: { $sum: 1 },
        omset: { $sum: { $cond: ['$isPaid', '$totalCost', 0] } },
        laba:  { $sum: { $cond: ['$isPaid', '$profit',   0] } },
      }},
      { $sort: { '_id.tahun': -1, '_id.bulan': -1 } }
    ]);

    const BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const data  = result.map(r => ({
      bulan: r._id.bulan, tahun: r._id.tahun,
      label: `${BULAN[r._id.bulan]} ${r._id.tahun}`,
      jumlahTx: r.jumlahTx, omset: r.omset, laba: r.laba
    }));

    res.json({ success: true, data });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET /api/service/arsip/:bulan/:tahun — detail transaksi bulan tertentu
exports.getArsipDetail = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const bulan   = parseInt(req.params.bulan);
    const tahun   = parseInt(req.params.tahun);
    const TZ_OFFSET = 7 * 60 * 60 * 1000;
    const start   = new Date(Date.UTC(tahun, bulan - 1, 1) - TZ_OFFSET);
    const end     = new Date(Date.UTC(tahun, bulan, 1) - TZ_OFFSET - 1);

    const txs = await ServiceTransaction.find({
      isVoid: { $ne: true },
      status: { $in: ['diambil', 'batal'] },
      completedAt: { $gte: start, $lte: end },
      ...cabangQ
    }).sort({ receivedAt: -1 }).populate('createdBy', 'name');

    const paidTxs  = txs.filter(t => t.isPaid);
    const omset    = paidTxs.reduce((s, t) => s + t.totalCost, 0);
    const laba     = paidTxs.reduce((s, t) => s + t.profit, 0);

    const fins = await ServiceFinance.find({ date: { $gte: start, $lte: end }, ...cabangQ });
    const totalExpense = fins.filter(f => f.type === 'pengeluaran').reduce((s, f) => s + f.amount, 0);

    const BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

    res.json({ success: true, data: {
      label: `${BULAN[bulan]} ${tahun}`,
      bulan, tahun, jumlahTx: txs.length, omset, laba, totalExpense,
      labaBersih: laba - totalExpense,
      transactions: txs
    }});
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// ══════════════════════════════════════════════════════════════════════════
// ARSIP KEUANGAN SERVICE — otomatis per bulan (bulan sebelum bulan ini)
// ══════════════════════════════════════════════════════════════════════════

// GET /api/service/finance/arsip — list bulan yang ada arsip keuangannya
exports.getArsipKeuanganList = async (req, res) => {
  try {
    const cabangQ  = req.cabangFilter || {};
    const now      = new Date();
    const TZ_OFFSET = 7 * 60 * 60 * 1000;
    const bulanIni = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1) - TZ_OFFSET);

    const result = await ServiceFinance.aggregate([
      { $match: { date: { $lt: bulanIni }, ...cabangQ } },
      { $group: {
        _id: { tahun: { $year: { date: '$date', timezone: 'Asia/Jakarta' } }, bulan: { $month: { date: '$date', timezone: 'Asia/Jakarta' } } },
        jumlahCatatan:    { $sum: 1 },
        totalPemasukan:   { $sum: { $cond: [{ $eq: ['$type', 'pemasukan'] },   '$amount', 0] } },
        totalPengeluaran: { $sum: { $cond: [{ $eq: ['$type', 'pengeluaran'] }, '$amount', 0] } },
      }},
      { $sort: { '_id.tahun': -1, '_id.bulan': -1 } }
    ]);

    const BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const data  = result.map(r => ({
      bulan: r._id.bulan, tahun: r._id.tahun,
      label: `${BULAN[r._id.bulan]} ${r._id.tahun}`,
      jumlahCatatan: r.jumlahCatatan,
      totalPemasukan: r.totalPemasukan,
      totalPengeluaran: r.totalPengeluaran,
    }));

    res.json({ success: true, data });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET /api/service/finance/arsip/detail?bulan=&tahun= — detail catatan keuangan bulan tertentu
exports.getArsipKeuanganDetail = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const bulan   = parseInt(req.query.bulan);
    const tahun   = parseInt(req.query.tahun);
    if (!bulan || !tahun) return res.status(400).json({ success: false, message: 'bulan dan tahun wajib diisi' });

    const TZ_OFFSET = 7 * 60 * 60 * 1000;
    const start = new Date(Date.UTC(tahun, bulan - 1, 1) - TZ_OFFSET);
    const end   = new Date(Date.UTC(tahun, bulan, 1) - TZ_OFFSET - 1);

    const data = await ServiceFinance.find({ date: { $gte: start, $lte: end }, ...cabangQ })
      .sort({ date: -1 })
      .populate('createdBy', 'name');

    const totalPemasukan   = data.filter(d => d.type === 'pemasukan').reduce((s, d) => s + d.amount, 0);
    const totalPengeluaran = data.filter(d => d.type === 'pengeluaran').reduce((s, d) => s + d.amount, 0);

    const BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

    res.json({ success: true, data: {
      label: `${BULAN[bulan]} ${tahun}`,
      bulan, tahun,
      jumlahCatatan: data.length,
      totalPemasukan, totalPengeluaran,
      catatan: data,
    }});
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};
