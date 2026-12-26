const router = require('express').Router();
const ctrl   = require('../controllers/serviceController');
const { protect, adminAtauOwnerCabang, ownerWajibCabangSaatMenulis, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur, wajibFitur, saringAngka } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur, saringAngka);
router.use(ownerWajibCabangSaatMenulis);

// ── Keuangan Servis (harus di atas /:id) ─────────────────────
router.get ('/finance/arsip',        ctrl.getArsipKeuanganList);
router.get ('/finance/arsip/detail', ctrl.getArsipKeuanganDetail);
router.get ('/finance',       ctrl.getFinance);
router.post('/finance',       ctrl.createFinance);
router.put   ('/finance/:id', adminAtauOwnerCabang, ctrl.updateFinance);
router.delete('/finance/:id', adminAtauOwnerCabang, ctrl.deleteFinance);

// ── Arsip Servis ─────────────────────────────────────────────
router.get('/arsip',              ctrl.getArsipList);
router.get('/arsip/:bulan/:tahun',ctrl.getArsipDetail);

// ── Transaksi Servis ──────────────────────────────────────────
router.get ('/',        ctrl.getAll);
router.get ('/summary', ctrl.getSummary);
router.get ('/:id',     ctrl.getOne);
router.post('/',        wajibFitur('servis'), ctrl.create);
router.put ('/:id',     ctrl.update);
router.delete('/:id',   adminAtauOwnerCabang, ctrl.voidService);

module.exports = router;
