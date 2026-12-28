const router = require('express').Router();
const ctrl = require('../controllers/transferCabangController');
const { protect } = require('../middleware/auth');

// Cabang dan izin diperiksa di controller, karena satu transfer menyangkut dua cabang.
router.use(protect);
router.get('/',        ctrl.riwayat);
router.get('/cabang',  ctrl.cabang);
router.get('/isi',     ctrl.isi);
router.get('/masuk',   ctrl.masuk);
router.post('/barang', ctrl.kirimBarang);
router.post('/saldo',  ctrl.kirimSaldo);
router.post('/:id/terima',   ctrl.terima);
router.post('/:id/batal',    ctrl.batal);
router.post('/:id/putuskan', ctrl.putuskan);

module.exports = router;
