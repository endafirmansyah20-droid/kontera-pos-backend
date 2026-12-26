// routes/auth.js
const router = require('express').Router();
const ctrl = require('../controllers/authController');
const { protect, adminOnly, ownerOnly, ownerStrict, adminAtauOwnerCabang, cabangFilterWithOwner } = require('../middleware/auth');
const lupa = require('../controllers/lupaPasswordController');
const { batasLogin, batasPermintaan } = require('../utils/batasLogin');

router.post('/login', batasLogin('toko'), ctrl.login);
router.post('/google', ctrl.googleLogin);
router.post('/google/aplikasi', batasPermintaan('google-aplikasi', 60), ctrl.googleUntukAplikasi);
router.post('/google/tukar', batasPermintaan('google-tukar', 60), ctrl.tukarKodeMasuk);
router.post('/lupa-password', batasPermintaan('lupa', 20), lupa.mintaKode);
router.post('/lupa-password/cek', batasPermintaan('lupa-cek', 60), lupa.cekKode);
router.post('/lupa-password/baru', batasPermintaan('lupa-baru', 60), lupa.passwordBaru);
router.post('/register', protect, ownerOnly, ctrl.register); // owner/superadmin
router.get('/me', protect, ctrl.getMe);
router.get('/users', protect, cabangFilterWithOwner, adminAtauOwnerCabang, ctrl.getUsers);
router.put('/users/:id', protect, adminOnly, ctrl.updateUser);
router.delete('/users/:id', protect, adminOnly, ctrl.deleteUser);
router.put('/users/:id/reset-password', protect, adminOnly, ctrl.resetPassword);
router.put('/change-my-password', protect, ctrl.changeMyPassword);
router.post('/ganti-email', protect, ownerStrict, batasPermintaan('ganti-email', 20), lupa.mintaGantiEmail);
router.post('/ganti-email/simpan', protect, ownerStrict, batasPermintaan('ganti-email-simpan', 60), lupa.simpanGantiEmail);

module.exports = router;
