const router = require('express').Router();
const ctrl = require('../controllers/closingKasController');
const { protect, adminOnly, ownerWajibCabangSaatMenulis, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur);
router.use(ownerWajibCabangSaatMenulis);
router.get('/summary', ctrl.getSummaryHariIni);
router.get('/kas-summary', ctrl.getKasSummary);
router.get('/kas-snapshot-arsip', ctrl.getKasSnapshotArsip);
router.get('/riwayat', ctrl.getRiwayat);
router.get('/arsip', ctrl.getArsipClosing);
router.get('/:id', ctrl.getDetail);
router.post('/', ctrl.createClosing);
router.post('/setor-plus', ctrl.setorUangPlus);
router.post('/reset-cash-minus', adminOnly, ctrl.resetCashMinus);

module.exports = router;