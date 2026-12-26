const router = require('express').Router();
const { getFinance, createFinance, updateFinance, deleteFinance, getFinanceSummary, getFinanceAllCabang } = require('../controllers/mainController');
const { protect, superAdminOnly, cabangFilterWithOwner } = require('../middleware/auth');
const mongoose = require('mongoose');
const Cabang = require('../models/Cabang');
const { Finance } = require('../models/index');

const { muatFitur, saringAngka } = require('../utils/fitur');

router.use(protect);
router.get('/all-cabang', superAdminOnly, getFinanceAllCabang);

router.use(cabangFilterWithOwner);
router.use(muatFitur, saringAngka);

// Admin ATAU owner boleh edit/delete
const adminOrOwner = (req, res, next) => {
  const role = req.user?.role;
  if (['admin','superadmin','owner','karyawan'].includes(role)) return next();
  return res.status(403).json({ success: false, message: 'Akses ditolak' });
};

// Halaman Keuangan Owner (juga di APK lama) mengubah/menghapus catatan tanpa ?cabang.
// Cabangnya diambil dari catatan itu sendiri, setelah dipastikan milik owner tersebut,
// supaya saldo yang dikoreksi adalah saldo cabang yang benar.
const cabangDariCatatan = async (req, res, next) => {
  try {
    if (req.user.role !== 'owner' || req.query.cabang) return next();
    const catatan = mongoose.isValidObjectId(req.params.id)
      ? await Finance.findById(req.params.id).select('cabang') : null;
    const milik = catatan?.cabang && await Cabang.exists({ _id: catatan.cabang, owner: req.user._id });
    if (!milik) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    req.cabangFilter = { cabang: catatan.cabang };
    next();
  } catch (err) { next(err); }
};

router.get('/',        getFinance);
router.get('/summary', getFinanceSummary);
router.post('/',       createFinance);
router.put('/:id',     adminOrOwner, cabangDariCatatan, updateFinance);
router.delete('/:id',  adminOrOwner, cabangDariCatatan, deleteFinance);

module.exports = router;
