const router = require('express').Router();
const { protect, ownerStrict } = require('../middleware/auth');
const ctrl = require('../controllers/kartuSimController');

router.use(protect);
router.get   ('/',               ctrl.batasi, ctrl.daftar);
router.post  ('/',               ownerStrict, ctrl.batasi, ctrl.tambah);
router.put   ('/:id',            ownerStrict, ctrl.batasi, ctrl.ubah);
router.delete('/:id',            ownerStrict, ctrl.batasi, ctrl.hapus);
router.patch ('/:id/perpanjang', ctrl.batasi, ctrl.perpanjang);

module.exports = router;
