const express = require('express');
const router  = express.Router();
const { protect, staffOnly } = require('../middleware/auth');
const { imageUploader } = require('../utils/uploader');
const {
  checkIn, checkOut, ajukanIzin, getHariIni, getRiwayat,
  ajukanLembur, getRiwayatLembur,
} = require('../controllers/absensiController');

const upload = imageUploader('absensi'); // 2MB, jpg/png/webp

// Semua endpoint butuh login + role admin/karyawan
const { muatFitur, wajibFitur } = require('../utils/fitur');

router.use(protect, staffOnly, muatFitur);

router.post('/checkin', wajibFitur('absen'),       upload.single('foto'),     checkIn);
router.post('/checkout',       upload.single('foto'),     checkOut);
router.post('/izin', wajibFitur('absen'),          upload.single('lampiran'), ajukanIzin);
router.get('/hari-ini',                                   getHariIni);
router.get('/riwayat',                                    getRiwayat);
router.post('/lembur', wajibFitur('absen'),                                   ajukanLembur);
router.get('/lembur/riwayat',                             getRiwayatLembur);

module.exports = router;
