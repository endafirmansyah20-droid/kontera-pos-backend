const router = require('express').Router();
const {
  getSalesReport, getMonthlyReport, getMonthlyDetail,
  exportExcel, exportPDF, getModalSummary,
  exportModalExcel, exportModalPDF,
  exportServiceExcel, exportServicePDF,
} = require('../controllers/mainController');
const { protect, cabangFilterWithOwner } = require('../middleware/auth');

const { muatFitur, wajibIzin, saringAngka } = require('../utils/fitur');

router.use(protect);
router.use(cabangFilterWithOwner);
router.use(muatFitur, saringAngka);
router.get('/sales',                getSalesReport);
router.get('/monthly',              getMonthlyReport);
router.get('/monthly-detail',       getMonthlyDetail);
router.get('/export/excel',         wajibIzin('laba'), exportExcel);
router.get('/export/pdf',           wajibIzin('laba'), exportPDF);
router.get('/modal-summary',        wajibIzin('modal'), getModalSummary);
router.get('/export/modal/excel',   wajibIzin('modal'), exportModalExcel);
router.get('/export/modal/pdf',     wajibIzin('modal'), exportModalPDF);
router.get('/export/service/excel', wajibIzin('laba'), exportServiceExcel);
router.get('/export/service/pdf',   wajibIzin('laba'), exportServicePDF);

module.exports = router;
