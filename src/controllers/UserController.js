const withdrawalService = require('../services/WithdrawalService');
const balanceService = require('../services/BalanceService');
const userRepo = require('../repositories/UserRepository');

/**
 * UserController — handles user-facing endpoints (withdraw, balance, transactions).
 */
class UserController {
  /**
   * POST /users/:id/withdraw
   * Attempt a withdrawal (enforces 24h cooldown, balance check, concurrency lock).
   */
  async withdraw(req, res) {
    try {
      const { id } = req.params;
      const { amount } = req.body;

      if (amount === undefined || amount === null) {
        return res.status(400).json({ error: 'Missing required field: amount' });
      }

      const result = await withdrawalService.withdraw(id, amount);
      return res.status(200).json(result);
    } catch (err) {
      const statusCode = err.statusCode || 500;
      const response = { error: err.message };
      if (err.nextAllowedAt) response.nextAllowedAt = err.nextAllowedAt;
      if (err.availableBalance !== undefined) response.availableBalance = err.availableBalance;
      return res.status(statusCode).json(response);
    }
  }

  /**
   * GET /users/:id/balance
   * Get current withdrawable balance + breakdown.
   */
  getBalance(req, res) {
    try {
      const { id } = req.params;
      const user = userRepo.findById(id);
      if (!user) {
        return res.status(404).json({ error: `User ${id} not found` });
      }
      const result = balanceService.getBalanceBreakdown(id);
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /users/:id/transactions
   * Get full ledger for the user.
   */
  getTransactions(req, res) {
    try {
      const { id } = req.params;
      const user = userRepo.findById(id);
      if (!user) {
        return res.status(404).json({ error: `User ${id} not found` });
      }
      const transactions = balanceService.getTransactions(id);
      return res.status(200).json({ userId: id, transactions });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * POST /users
   * Create a new user (convenience endpoint for testing/seeding).
   */
  createUser(req, res) {
    try {
      const { name, email, id } = req.body;
      if (!name) {
        return res.status(400).json({ error: 'Missing required field: name' });
      }
      const user = userRepo.create({ id, name, email });
      return res.status(201).json(user);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }
}

module.exports = new UserController();
