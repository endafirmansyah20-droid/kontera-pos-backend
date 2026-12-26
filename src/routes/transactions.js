const router = require('express').Router();
const ctrl = require('../controllers/transactionController');
const { protect, adminOnly, adminAtauOwnerCabang, ownerWajibCabang, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur, saringAngka } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur, saringAngka);
router.get('/', ctrl.getTransactions);
router.get('/voided/list', adminAtauOwnerCabang, ctrl.getVoidedTransactions);
router.get('/anomaly/count', adminOnly, ctrl.getAnomalyCount);
router.get('/today-summary', ctrl.getTodaySummary);
router.get('/:id', ctrl.getTransaction);
router.post('/', ownerWajibCabang, ctrl.createTransaction); // owner ikut jaga kasir: wajib pilih cabang
router.put('/:id/void', protect, ctrl.voidTransaction); // izin batal; karyawan hanya transaksi hari ini
router.get('/per-sumber/:akunId', protect, ctrl.getTransaksiPerSumber);
router.put('/:transactionId/item/:itemId', protect, ctrl.editItemTransaksi);
router.get('/hutang/list', ctrl.getHutangPelanggan);
router.post('/:id/bayar-hutang', ctrl.bayarHutang);

module.exports = router;
