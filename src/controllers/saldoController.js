const mongoose = require('mongoose');
const Saldo = require('../models/Saldo');
const MutasiSaldo = require('../models/MutasiSaldo');
const { ubahSaldo } = require('../utils/saldo');

// Kolom internal yang tidak perlu dikirim ke aplikasi
const KOLOM_MUTASI = '-saldo -cabang -urut -invoice -__v';

const DEFAULT_AKUN = [
  { akunId: 'radar_pulsa',     namaAkun: 'Radar Pulsa',     group: 'Server Pulsa', icon: '📡' },
  { akunId: 'mitra_bukalapak', namaAkun: 'Mitra Bukalapak', group: 'Server Pulsa', icon: '🛒' },
  { akunId: 'digipos',         namaAkun: 'Digipos',          group: 'Server Pulsa', icon: '💻' },
  { akunId: 'brimo',           namaAkun: 'BRIMO',            group: 'Bank',         icon: '🏦' },
  { akunId: 'bri_merchant',    namaAkun: 'BRI Merchant',     group: 'Bank',         icon: '🏧' },
  { akunId: 'bca',             namaAkun: 'BCA',              group: 'Bank',         icon: '🏦' },
  { akunId: 'seabank',         namaAkun: 'SeaBank',          group: 'Bank',         icon: '🏦' },
  { akunId: 'dana1',           namaAkun: 'DANA 1',           group: 'E-Wallet',     icon: '💙' },
  { akunId: 'dana2',           namaAkun: 'DANA 2',           group: 'E-Wallet',     icon: '💙' },
  { akunId: 'ovo',             namaAkun: 'OVO',              group: 'E-Wallet',     icon: '💜' },
  { akunId: 'gopay',           namaAkun: 'GoPay',            group: 'E-Wallet',     icon: '💚' },
  { akunId: 'isaku',           namaAkun: 'ISAKU',            group: 'E-Wallet',     icon: '🟠' },
  { akunId: 'tunai',           namaAkun: 'Kas Tunai',        group: 'Tunai',        icon: '💵' },
];

// Init akun default per cabang jika belum ada
const initAkunPerCabang = async (cabangId) => {
  const existing = await Saldo.find({ cabang: cabangId }).select('akunId');
  const existingIds = new Set(existing.map(s => s.akunId));

  for (const akun of DEFAULT_AKUN) {
    if (!existingIds.has(akun.akunId)) {
      try {
        await Saldo.create({ ...akun, saldo: 0, cabang: cabangId });
      } catch (e) {
        // Jika unique conflict, skip
      }
    }
  }
};

// GET semua akun saldo
exports.getAllSaldo = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const cabangId = req.user.cabang?._id || req.user.cabang || null;

    // Auto-init akun default untuk cabang ini jika belum ada
    if (cabangId) {
      const count = await Saldo.countDocuments({ cabang: cabangId });
      if (count === 0) await initAkunPerCabang(cabangId);
    }

    const saldos = await Saldo.find({ isActive: true, ...cabangQ }).select('-mutasi').sort('group namaAkun');
    const totalSaldo = saldos
      .filter(a => a.akunId !== 'tunai' && !a.akunId.startsWith('tunai-'))
      .reduce((s, a) => s + a.saldo, 0);
    res.json({ success: true, data: saldos, totalSaldo });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET mutasi per akun.
// ?page=<n>&limit=<n> → semua riwayat per halaman, terbaru dulu.
// Tanpa ?page → perilaku lama (100 terakhir bulan ini), dipakai APK versi lama.
exports.getMutasi = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};

    if (req.query.page !== undefined) {
      const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));

      const info = await Saldo.findOne({ akunId: req.params.akunId, ...cabangQ }).select('-mutasi');
      if (!info) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan' });

      const total = info.jumlahMutasi || 0;

      // `urut` berurutan tanpa celah, jadi halaman bisa diambil langsung lewat nomornya.
      const end   = Math.max(0, total - (page - 1) * limit);
      const start = Math.max(0, end - limit);
      const data = end > start
        ? await MutasiSaldo.find({ saldo: info._id, urut: { $gt: start, $lte: end } })
            .sort('-urut').select(KOLOM_MUTASI).populate('createdBy', 'name')
        : [];

      return res.json({
        success: true, data, total, page, pages: Math.max(1, Math.ceil(total / limit)),
        akun: { namaAkun: info.namaAkun, saldo: info.saldo, icon: info.icon, iconFile: info.iconFile }
      });
    }

    const akun = await Saldo.findOne({ akunId: req.params.akunId, ...cabangQ }).select('-mutasi');
    if (!akun) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan' });

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);

    const mutasi = await MutasiSaldo.find({ saldo: akun._id, createdAt: { $gte: monthStart } })
      .sort('-urut').limit(100).select(KOLOM_MUTASI).populate('createdBy', 'name');

    res.json({ success: true, data: mutasi, akun: { namaAkun: akun.namaAkun, saldo: akun.saldo, icon: akun.icon, iconFile: akun.iconFile } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST isi saldo / top up
exports.topUpSaldo = async (req, res) => {
  try {
    const { akunId, amount, keterangan } = req.body;
    if (!amount || amount === 0) return res.status(400).json({ success: false, message: 'Nominal tidak valid' });

    const cabangQ = req.cabangFilter || {};
    // Response tetap perlu field lain; riwayat lama tidak ikut dimuat.
    const akun = await Saldo.findOne({ akunId, ...cabangQ }).select('-mutasi');
    if (!akun) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan' });

    const nominal = Number(amount);
    const { saldoAfter: newSaldo } = await ubahSaldo(akun._id, {
      delta: nominal, // bisa + atau -
      type: nominal >= 0 ? 'masuk' : 'keluar',
      amount: Math.abs(nominal),
      keterangan: keterangan || (nominal >= 0 ? 'Top Up Saldo' : 'Pengurangan Saldo'),
      createdBy: req.user?._id,
    });
    akun.saldo = newSaldo; // sinkron ke doc lokal untuk response

    const io = req.app.get('io');
    io?.emit('saldoUpdated', { akunId, saldo: newSaldo });

    res.json({ success: true, data: akun, message: 'Saldo berhasil diupdate' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST transfer antar akun
exports.transferSaldo = async (req, res) => {
  const { fromAkunId, toAkunId, amount, keterangan, biayaTransfer } = req.body;
  if (!amount || amount <= 0) return res.status(400).json({ success: false, message: 'Nominal tidak valid' });
  if (fromAkunId === toAkunId) return res.status(400).json({ success: false, message: 'Akun asal & tujuan tidak boleh sama' });

  const cabangQ = req.cabangFilter || {};
  const session = await mongoose.startSession();
  let fromNama, toNama;
  try {
    await session.withTransaction(async () => {
      const fromAkun = await Saldo.findOne({ akunId: fromAkunId, ...cabangQ }).select('-mutasi').session(session);
      const toAkun   = await Saldo.findOne({ akunId: toAkunId, ...cabangQ }).select('-mutasi').session(session);
      if (!fromAkun || !toAkun) throw { status: 404, message: 'Akun tidak ditemukan' };

      const totalKeluar = Number(amount) + (Number(biayaTransfer) || 0);
      if (fromAkun.saldo < totalKeluar) throw { status: 400, message: `Saldo ${fromAkun.namaAkun} tidak mencukupi` };

      const ket = keterangan || `Transfer ke ${toAkun.namaAkun}`;

      // Kurangi saldo asal
      await ubahSaldo(fromAkun._id, {
        delta: -totalKeluar,
        type: 'keluar',
        amount: totalKeluar,
        keterangan: ket,
        createdBy: req.user._id,
      }, session);

      // Tambah saldo tujuan
      await ubahSaldo(toAkun._id, {
        delta: Number(amount),
        type: 'masuk',
        amount: Number(amount),
        keterangan: `Transfer dari ${fromAkun.namaAkun}`,
        createdBy: req.user._id,
      }, session);

      fromNama = fromAkun.namaAkun;
      toNama   = toAkun.namaAkun;
    });

    const io = req.app.get('io');
    io?.emit('saldoUpdated');

    res.json({ success: true, message: `Transfer berhasil: ${fromNama} → ${toNama}` });
  } catch (err) {
    if (err && err.status) return res.status(err.status).json({ success: false, message: err.message });
    res.status(500).json({ success: false, message: err.message });
  } finally {
    await session.endSession();
  }
};

// POST koreksi saldo manual (admin)
exports.koreksiSaldo = async (req, res) => {
  try {
    const { akunId, saldoBaru, keterangan } = req.body;
    const cabangQ = req.cabangFilter || {};
    const akun = await Saldo.findOne({ akunId, ...cabangQ }).select('-mutasi');
    if (!akun) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan' });
    const { saldoAfter } = await ubahSaldo(akun._id, {
      atur: Number(saldoBaru),
      keterangan: keterangan || 'Koreksi Saldo Manual',
      createdBy: req.user._id,
    });
    akun.saldo = saldoAfter; // sinkron untuk response
    res.json({ success: true, data: akun, message: 'Saldo berhasil dikoreksi' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// POST kurangi saldo (dipanggil dari transaksi)
exports.kurangiSaldo = async (akunId, amount, keterangan, userId, refTransaksi) => {
  try {
    const akun = await Saldo.findOne({ akunId }, { _id: 1, saldo: 1 });
    if (!akun) return;
    await ubahSaldo(akun._id, {
      delta: -Number(amount),
      type: 'keluar',
      amount: Number(amount),
      keterangan,
      refTransaksi,
      createdBy: userId,
    });
  } catch (err) { console.error('Error kurangi saldo:', err.message); }
};

// POST tambah akun saldo baru
exports.tambahAkun = async (req, res) => {
  try {
    const { akunId, namaAkun, group, icon, iconFile, allowedMenus, menuOrder } = req.body;
    if (!akunId || !namaAkun || !group) {
      return res.status(400).json({ success: false, message: 'akunId, namaAkun, dan group wajib diisi' });
    }
    const cabangId = req.user.role === 'superadmin' ? null : (req.user.cabang?._id || req.user.cabang || null);
    const cabangQ = req.cabangFilter || {};
    // Cek duplikat akunId per cabang
    const existing = await Saldo.findOne({ akunId, ...cabangQ });
    if (existing) return res.status(400).json({ success: false, message: 'ID Akun sudah digunakan di cabang ini' });

    const akun = await Saldo.create({
      akunId, namaAkun, group,
      icon: icon || '💳',
      iconFile: iconFile || '',
      saldo: 0,
      allowedMenus: Array.isArray(allowedMenus) ? allowedMenus : [],
      menuOrder:    Array.isArray(menuOrder)    ? menuOrder    : [],
      cabang: cabangId,
    });
    res.status(201).json({ success: true, data: akun, message: 'Akun berhasil ditambahkan' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// PUT update akun saldo
exports.updateAkun = async (req, res) => {
  try {
    const { namaAkun, group, icon, iconFile, isActive, allowedMenus, menuOrder } = req.body;
    const update = { namaAkun, group, icon, isActive };
    if (iconFile     !== undefined) update.iconFile     = iconFile;
    if (allowedMenus !== undefined) update.allowedMenus = Array.isArray(allowedMenus) ? allowedMenus : [];
    if (menuOrder    !== undefined) update.menuOrder    = Array.isArray(menuOrder)    ? menuOrder    : [];
    const akun = await Saldo.findOneAndUpdate(
      { akunId: req.params.akunId, ...(req.cabangFilter || {}) },
      update,
      { new: true, runValidators: true }
    );
    if (!akun) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan' });
    res.json({ success: true, data: akun, message: 'Akun berhasil diupdate' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// DELETE nonaktifkan akun saldo
exports.deleteAkun = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const akun = await Saldo.findOne({ akunId: req.params.akunId, ...cabangQ });
    if (!akun) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan' });
    if (akun.saldo !== 0) return res.status(400).json({ success: false, message: 'Saldo harus 0 sebelum dihapus' });
    akun.isActive = false;
    await akun.save({ validateBeforeSave: false });
    res.json({ success: true, message: 'Akun dinonaktifkan' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// GET semua akun termasuk nonaktif (untuk admin)
exports.getAllAkunAdmin = async (req, res) => {
  try {
    const cabangQ = req.cabangFilter || {};
    const saldos = await Saldo.find({ ...cabangQ }).select('-mutasi').sort('group namaAkun');
    res.json({ success: true, data: saldos });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};
