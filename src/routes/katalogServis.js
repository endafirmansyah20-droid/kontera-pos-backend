const router = require('express').Router();
const ctrl = require('../controllers/katalogServisController');
const { protect, superAdminOnly } = require('../middleware/auth');

router.use(protect);
router.get('/',       ctrl.daftar);
router.post('/awal',  superAdminOnly, ctrl.isiAwal);
router.post('/',      superAdminOnly, ctrl.tambah);
router.put('/:id',    superAdminOnly, ctrl.ubah);
router.delete('/:id', superAdminOnly, ctrl.hapus);

module.exports = router;
