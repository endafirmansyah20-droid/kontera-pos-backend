const router = require('express').Router();
const { batasLogin } = require('../utils/batasLogin');
const { investorLogin, getInvestorStats, getInvestorChart, getInvestorSaldo, getInvestorMonthly } = require('../controllers/mainController');

router.post('/login',   batasLogin('investor'), investorLogin);
router.get('/stats',    getInvestorStats);
router.get('/chart',    getInvestorChart);
router.get('/saldo',    getInvestorSaldo);
router.get('/monthly',  getInvestorMonthly);

module.exports = router;
