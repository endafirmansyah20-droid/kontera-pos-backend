const router = require('express').Router();
const ctrl = require('../controllers/gajiController');
const { protect, ownerStrict, staffOnly } = require('../middleware/auth');

router.use(protect);
router.get('/saya',              staffOnly,   ctrl.slipSaya);
// Hanya Owner. Admin cabang dan developer tidak bisa melihat gaji karyawan.
router.get('/aturan',            ownerStrict, ctrl.aturan);
router.put('/aturan',            ownerStrict, ctrl.simpanAturan);
router.put('/karyawan/:userId',  ownerStrict, ctrl.simpanData);
router.get('/',                  ownerStrict, ctrl.daftar);
router.post('/kirim',            ownerStrict, ctrl.kirim);
router.put('/slip/:userId',      ownerStrict, ctrl.koreksi);
router.post('/slip/:userId/buka', ownerStrict, ctrl.buka);

module.exports = router;
