const router = require('express').Router();
const ctrl   = require('../controllers/pointController');
const { protect, adminOnly, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur, wajibFitur } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur);
router.get ('/preview',          ctrl.previewPoints);
router.get ('/:id',              ctrl.getCustomerPoints);
router.post('/:id/activate',     adminOnly, ctrl.activateMember);
router.post('/:id/add',          adminOnly, wajibFitur('poin'), ctrl.addPointsManual);
router.post('/redeem',           wajibFitur('poin'), ctrl.redeemPoints);

module.exports = router;
