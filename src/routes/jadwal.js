const router = require('express').Router();
const { protect, staffOnly, ownerStrict, cabangFilterWithOwner, adminAtauOwnerCabang } = require('../middleware/auth');
const { muatFitur, wajibIzin } = require('../utils/fitur');
const ctrl = require('../controllers/jadwalController');

router.use(protect);
router.get('/saya', staffOnly, ctrl.saya);

// Owner memilih cabangnya (?cabang=), admin hanya cabangnya sendiri dan perlu izin Owner.
const atur = [cabangFilterWithOwner, adminAtauOwnerCabang, (req, res, next) => (req.user.cabang ? next() : res.status(400).json({ success: false, message: 'Pilih cabang terlebih dahulu' })), muatFitur, wajibIzin('jadwal')];
router.get('/', atur, ctrl.baca);
router.put('/', atur, ctrl.simpan);
router.put('/shift', ownerStrict, atur, ctrl.simpanShift);

module.exports = router;
