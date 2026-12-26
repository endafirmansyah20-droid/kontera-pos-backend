const router = require('express').Router();
const { status, cobaLagi, unduh } = require('../controllers/backupController');
const { protect, superAdminOnly } = require('../middleware/auth');

router.use(protect);
router.use(superAdminOnly);
router.get('/status',         status);
router.post('/coba-lagi',     cobaLagi);
router.get('/unduh/:tanggal', unduh);

// Cara lama memuat seluruh database ke memori server dan isinya tidak lengkap.
router.get(['/info', '/download'], (req, res) =>
  res.status(410).json({ success: false, message: 'Perbarui aplikasi untuk memakai backup yang baru' }));

module.exports = router;
