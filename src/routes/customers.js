// customers.js
const custRouter = require('express').Router();
const { getCustomers, createCustomer, updateCustomer, deleteCustomer, getCustomerTransactions } = require('../controllers/mainController');
const { protect, adminOnly, ownerWajibCabang, cabangFilterWithOwner } = require('../middleware/auth');
custRouter.use(protect);
custRouter.use(cabangFilterWithOwner);
custRouter.get('/', getCustomers);
custRouter.post('/', ownerWajibCabang, createCustomer);
custRouter.put('/:id', updateCustomer);
custRouter.delete('/:id', adminOnly, deleteCustomer);
custRouter.get('/:id/transactions', getCustomerTransactions);
module.exports = custRouter;
