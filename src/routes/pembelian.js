const router = require('express').Router();
const ctrl = require('../controllers/pembelianController');
const { protect, adminAtauOwnerCabang, ownerWajibCabang, cabangFilterWithOwner } = require('../middleware/auth');

router.use(protect);
router.use(cabangFilterWithOwner);
router.get('/', ctrl.getAll);
router.get('/:id', ctrl.getDetail);
router.post('/', ownerWajibCabang, ctrl.create);
router.post('/update-harga', ownerWajibCabang, ctrl.updateHargaJual);
router.post('/:id/batalkan', adminAtauOwnerCabang, ctrl.batalkan);
router.put('/:id', adminAtauOwnerCabang, ctrl.edit);

module.exports = router;