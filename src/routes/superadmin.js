const router = require('express').Router();
const c = require('../controllers/superadminController');
const transfer = require('../controllers/transferController');
const { protect, superAdminOnly } = require('../middleware/auth');

router.use(protect, superAdminOnly);
router.get('/dashboard', c.dashboard);
router.get('/pelanggan', c.pelanggan);
router.get('/langganan', c.langganan);
router.put('/langganan/:id/gratis', c.jadikanGratis);
router.put('/qris/:id/ditangani', c.qrisDitangani);
router.get('/transfer/:id/foto', transfer.foto);
router.put('/transfer/:id/terima', transfer.terima);
router.put('/transfer/:id/tolak', transfer.tolak);
router.get('/harga', c.ambilHarga);
router.put('/harga', c.simpanHarga);
router.put('/promo', c.simpanPromo);
router.get('/kapasitas', c.kapasitas);
router.get('/aktivitas', c.aktivitas);

module.exports = router;
