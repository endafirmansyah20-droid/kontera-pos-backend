const router = require('express').Router();
const c = require('../controllers/pembayaranController');
const { protect, ownerStrict } = require('../middleware/auth');

router.post('/midtrans', c.kabarMidtrans);
router.post('/qris', protect, ownerStrict, c.buat);
router.get('/qris/:orderId', protect, ownerStrict, c.lihat);

module.exports = router;
