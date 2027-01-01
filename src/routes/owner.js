const express = require('express');
const router  = express.Router();
const {
  register, getDashboard, requestTambahCabang,
  getAllSubscriptions, konfirmasiPembayaran, checkExpired,
  getUsers, getUserDetail, tambahUser, toggleUser, editUser, resetUserPassword,
  getEmployeeStats, getEmployeeTransactions, getCabangSummary, getRecentActivity,
  getHourlyChart, getDashboardWidgets, getPenjualanAnalytics, toggleCabang, batalkanCabang,
  getServiceSummary, getServiceList, getServiceDetail, getServiceAnalytics, getServiceFinance,
  getClosingRiwayat, getClosingDetail,
  getPembelianRiwayat, getPembelianDetail, getOwnerReportsMonthly, getOwnerReportsMonthlyDetail, getOwnerReportsMonthlyExcel,
  getOwnerNotifications, setTargetCabang, getModalHarian
} = require('../controllers/ownerController');
const {
  ownerListAbsensi, ownerSummaryAbsensi, ownerDetailAbsensi, ownerPerformaAbsensi,
  ownerApproveAbsensi, ownerSetCabangLokasi, ownerApproveLembur,
} = require('../controllers/absensiController');
const perangkatNotif = require('../controllers/perangkatNotifController');
const { protect, superAdminOnly, ownerStrict } = require('../middleware/auth');

// Guard: hanya owner (bukan admin/karyawan) yang boleh akses endpoint /api/owner/*
// Note: superadmin juga boleh (untuk debug/support).
const ownerOnly = (req, res, next) => {
  if (!['owner', 'superadmin'].includes(req.user?.role)) {
    return res.status(403).json({ success: false, message: 'Akses owner diperlukan' });
  }
  next();
};

router.post('/register',                                           register);
router.get('/dashboard',                          protect,         getDashboard);
router.post('/tambah-cabang',                     protect,         requestTambahCabang);
router.patch('/cabang/:cabangId/toggle',          protect,         toggleCabang);
router.patch('/cabang/:cabangId/batal',           protect,         batalkanCabang);
router.get('/users',                              protect,         getUsers);
router.get('/users/:userId',                      protect,         getUserDetail);
router.post('/users',                             protect,         tambahUser);
router.patch('/users/:userId/toggle',             protect,         toggleUser);
router.put('/users/:userId',                      protect,         editUser);
router.put('/users/:userId/reset-password',       protect,         resetUserPassword);
router.get('/employee-stats',                     protect,         getEmployeeStats);
router.get('/employee-transactions',              protect,         getEmployeeTransactions);
router.get('/cabang-summary',                     protect,         getCabangSummary);
router.get('/modal-harian',                       protect, ownerOnly, getModalHarian);
router.get('/recent-activity',                    protect,         getRecentActivity);
router.get('/hourly-chart',                       protect,         getHourlyChart);
router.get('/dashboard-widgets',                  protect,         getDashboardWidgets);
router.get('/penjualan-analytics',                protect,         getPenjualanAnalytics);
router.get('/service-summary',                    protect,         getServiceSummary);
router.get('/service-list',                       protect,         getServiceList);
router.get('/service-analytics',                  protect,         getServiceAnalytics);
router.get('/service-finance',                    protect,         getServiceFinance);
router.get('/service/:id',                        protect,         getServiceDetail);
router.get('/closing-riwayat',                    protect,         getClosingRiwayat);
router.get('/closing/:id',                        protect,         getClosingDetail);
router.get('/pembelian-riwayat',                  protect,         getPembelianRiwayat);
router.get('/pembelian/:id',                      protect,         getPembelianDetail);
router.get('/reports/monthly',                    protect,         getOwnerReportsMonthly);
router.get('/reports/monthly-detail',             protect,         getOwnerReportsMonthlyDetail);
router.get('/reports/monthly-detail/excel',       protect,         getOwnerReportsMonthlyExcel);
router.get('/notifications',                      protect,         getOwnerNotifications);
router.post('/perangkat-notif',                   protect,         perangkatNotif.daftar);
router.delete('/perangkat-notif',                 protect,         perangkatNotif.hapus);

// ── Absensi (lintas cabang milik owner) ─────────────────────────────────────
router.get('/absensi',                            protect, ownerOnly, ownerListAbsensi);
router.get('/absensi/summary',                    protect, ownerOnly, ownerSummaryAbsensi);
router.patch('/absensi/lembur/:lemburId/approve', protect, ownerOnly, ownerApproveLembur);
router.get('/users/:userId/performa-absensi',     protect, ownerOnly, ownerPerformaAbsensi);
router.get('/absensi/:id',                        protect, ownerOnly, ownerDetailAbsensi);
router.patch('/absensi/:id/approve',              protect, ownerOnly, ownerApproveAbsensi);
router.patch('/cabang/:id/lokasi',                protect, ownerOnly, ownerSetCabangLokasi);
router.put  ('/cabang/:id/target',                protect, ownerStrict, setTargetCabang);

// ── SuperAdmin ──────────────────────────────────────────────────────────────
router.get('/subscriptions',                      protect, superAdminOnly, getAllSubscriptions);
router.put('/subscriptions/:subscriptionId/konfirmasi', protect, superAdminOnly, konfirmasiPembayaran);
router.post('/check-expired',                     protect, superAdminOnly, checkExpired);

module.exports = router;
