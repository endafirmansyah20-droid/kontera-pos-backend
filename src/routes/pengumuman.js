const router = require('express').Router();
const ctrl = require('../controllers/pengumumanController');
const { protect, ownerOnly } = require('../middleware/auth');

router.use(protect);
router.get('/',           ctrl.untukSaya);
router.put('/baca-semua', ctrl.bacaSemua);
router.put('/:id/baca',   ctrl.baca);
// ownerOnly = Owner dan Super Admin; isi yang boleh dikirim dibedakan di controller.
router.get('/terkirim',   ownerOnly, ctrl.terkirim);
router.post('/',          ownerOnly, ctrl.kirim);
router.delete('/:id',     ownerOnly, ctrl.hapus);

module.exports = router;
