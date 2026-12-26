const router = require('express').Router();
const ctrl = require('../controllers/saldoController');
const { protect, adminAtauOwnerCabang, ownerWajibCabang, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur, wajibIzin, saringAngka } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur, saringAngka);

// Akun management
router.get('/', ctrl.getAllSaldo);
router.get('/admin/all', adminAtauOwnerCabang, ctrl.getAllAkunAdmin);
router.post('/akun', adminAtauOwnerCabang, ctrl.tambahAkun);
router.put('/akun/:akunId', adminAtauOwnerCabang, ctrl.updateAkun);
router.delete('/akun/:akunId', adminAtauOwnerCabang, ctrl.deleteAkun);

// Mutasi
router.get('/:akunId/mutasi', ctrl.getMutasi);
router.post('/topup', ownerWajibCabang, ctrl.topUpSaldo);
router.post('/transfer', ownerWajibCabang, ctrl.transferSaldo);
router.post('/koreksi', adminAtauOwnerCabang, wajibIzin('koreksi'), ctrl.koreksiSaldo);

module.exports = router;