const router = require('express').Router();
const ctrl = require('../controllers/kategoriProdukController');
const { protect, ownerStrict } = require('../middleware/auth');

router.use(protect);
router.get('/', ctrl.daftar);
router.post('/', ownerStrict, ctrl.tambah);
router.put('/:id', ownerStrict, ctrl.ubah);
router.delete('/:id', ownerStrict, ctrl.hapus);

module.exports = router;
