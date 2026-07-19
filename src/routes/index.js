const express = require('express');
const saleController = require('../controllers/SaleController');
const adminController = require('../controllers/AdminController');
const jobController = require('../controllers/JobController');
const userController = require('../controllers/UserController');
const payoutController = require('../controllers/PayoutController');

const router = express.Router();

// ─── User Routes ──────────────────────────────────────────────
router.post('/users', (req, res) => userController.createUser(req, res));
router.get('/users/:id/balance', (req, res) => userController.getBalance(req, res));
router.get('/users/:id/transactions', (req, res) => userController.getTransactions(req, res));
router.post('/users/:id/withdraw', (req, res) => userController.withdraw(req, res));

// ─── Sale Routes ──────────────────────────────────────────────
router.post('/sales', (req, res) => saleController.createSale(req, res));

// ─── Admin Routes ─────────────────────────────────────────────
router.post('/admin/sales/:id/reconcile', (req, res) => adminController.reconcileSale(req, res));

// ─── Job Routes ───────────────────────────────────────────────
router.post('/jobs/advance-payout', (req, res) => jobController.runAdvancePayoutJob(req, res));

// ─── Payout Routes ────────────────────────────────────────────
router.post('/payouts/:transactionId/mark-failed', (req, res) => payoutController.markFailed(req, res));

module.exports = router;
