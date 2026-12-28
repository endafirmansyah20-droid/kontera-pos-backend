const express = require('express');
const router = express.Router();
const c = require('../controllers/pembayaranController');
const { protect, ownerStrict } = require('../middleware/auth');

router.post('/ipaymu', express.urlencoded({ extended: false }), c.kabarIpaymu); // iPaymu bisa mengirim form atau JSON
router.post('/qris', protect, ownerStrict, c.buat);
router.get('/qris/:orderId', protect, ownerStrict, c.lihat);

module.exports = router;
