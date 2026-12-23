const router = require('express').Router();
const ctrl = require('../controllers/kritikSaranController');
const { protect, ownerStrict, superAdminOnly } = require('../middleware/auth');

router.use(protect);
router.get('/',        ownerStrict,    ctrl.milikSaya);
router.post('/',       ownerStrict,    ctrl.kirim);
router.put('/dibaca',  ownerStrict,    ctrl.tandaiDibaca);
router.get('/jumlah',                  ctrl.jumlah);
router.get('/semua',   superAdminOnly, ctrl.semua);
router.put('/:id',     superAdminOnly, ctrl.tanggapi);

module.exports = router;
