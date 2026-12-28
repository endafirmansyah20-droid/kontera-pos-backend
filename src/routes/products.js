const router = require('express').Router();
const ctrl = require('../controllers/productController');
const { protect, adminOnly, adminAtauOwnerCabang, ownerStrict, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur, saringAngka } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur, saringAngka);
router.get('/', ctrl.getProducts);
router.get('/low-stock', ctrl.getLowStock);
router.get('/harga-rugi', adminOnly, ctrl.getHargaRugi);
router.get('/by-code/:code', ctrl.getProductByCode);
router.post('/', adminAtauOwnerCabang, ctrl.createProduct);
router.post('/import', ownerStrict, adminAtauOwnerCabang, ctrl.importProducts);
router.post('/import-excel', ownerStrict, adminAtauOwnerCabang, ctrl.importExcel);
router.put('/:id', adminAtauOwnerCabang, ctrl.updateProduct);
router.delete('/:id', adminAtauOwnerCabang, ctrl.deleteProduct);
router.post('/:id/add-stock', adminAtauOwnerCabang, ctrl.addStock);
router.get('/:id/stock-logs', ctrl.getStockLogs);
router.patch('/:id/earn-points', adminOnly, ctrl.toggleEarnPoints);
router.post('/bulk-set-points', adminOnly, ctrl.bulkSetPointValue);

module.exports = router;
