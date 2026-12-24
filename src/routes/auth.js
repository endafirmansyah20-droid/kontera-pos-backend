// routes/auth.js
const router = require('express').Router();
const ctrl = require('../controllers/authController');
const { protect, adminOnly, ownerOnly, adminAtauOwnerCabang, cabangFilterWithOwner } = require('../middleware/auth');
const { batasLogin } = require('../utils/batasLogin');

router.post('/login', batasLogin('toko'), ctrl.login);
router.post('/google', ctrl.googleLogin);
router.post('/register', protect, ownerOnly, ctrl.register); // owner/superadmin
router.get('/me', protect, ctrl.getMe);
router.get('/users', protect, cabangFilterWithOwner, adminAtauOwnerCabang, ctrl.getUsers);
router.put('/users/:id', protect, adminOnly, ctrl.updateUser);
router.delete('/users/:id', protect, adminOnly, ctrl.deleteUser);
router.put('/users/:id/reset-password', protect, adminOnly, ctrl.resetPassword);
router.put('/change-my-password', protect, ctrl.changeMyPassword);

module.exports = router;
