const router = require('express').Router();
const ctrl   = require('../controllers/servicePriceController');
const { protect, adminAtauOwnerCabang, cabangFilterWithOwner } = require('../middleware/auth');

router.use(protect);
router.use(cabangFilterWithOwner);

router.get   ('/tipe', ctrl.getTipeHPList);
router.get   ('/',    ctrl.getServicePrices);
router.post  ('/',    adminAtauOwnerCabang, ctrl.createServicePrice);
router.put   ('/massal', adminAtauOwnerCabang, ctrl.simpanMassal); // di atas /:id
router.put   ('/:id', adminAtauOwnerCabang, ctrl.updateServicePrice);
router.delete('/:id', adminAtauOwnerCabang, ctrl.deleteServicePrice);

module.exports = router;
