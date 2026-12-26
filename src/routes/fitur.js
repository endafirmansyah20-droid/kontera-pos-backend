const router = require('express').Router();
const { protect, ownerStrict } = require('../middleware/auth');
const ctrl = require('../controllers/fiturController');

router.use(protect, ownerStrict);
router.get('/',       ctrl.baca);
router.put('/saklar', ctrl.saklar);
router.put('/izin',   ctrl.izin);

module.exports = router;
