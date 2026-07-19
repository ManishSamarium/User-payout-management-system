const payoutTransactionRepo = require('../repositories/PayoutTransactionRepository');
const userRepo = require('../repositories/UserRepository');
const balanceService = require('./BalanceService');
const PayoutTransaction = require('../models/PayoutTransaction');
const db = require('../db/Database');

/**
 * WithdrawalService — handles user withdrawal requests.
 * 
 * Business rules:
 * 1. A user can withdraw only once every 24 hours (based on last COMPLETED withdrawal).
 * 2. Withdrawal amount must not exceed available balance.
 * 3. Concurrent withdrawals by the same user are serialized via per-user mutex.
 * 4. Recovery credits do NOT reset the 24h timer (they're system-initiated, not user-initiated).
 * 
 * The 24h cooldown is tied to the timestamp of the last completed withdrawal transaction,
 * not to any mutable field. This makes it auditable and resilient to bugs.
 */
class WithdrawalService {
  /**
   * Attempt a withdrawal for a user.
   * @param {string} userId
   * @param {number} amount - Amount to withdraw
   * @param {Date} [now] - Optional current time override (for testing)
   * @returns {Promise<object>} Withdrawal result
   */
  async withdraw(userId, amount, now = new Date()) {
    // Validate user exists
    const user = userRepo.findById(userId);
    if (!user) throw new Error(`User ${userId} not found`);

    // Validate amount
    if (typeof amount !== 'number' || amount <= 0) {
      throw new Error('Withdrawal amount must be a positive number');
    }

    // Acquire per-user lock to prevent concurrent double-withdrawals
    const release = await db.acquireUserLock(userId);

    try {
      // Check 24h cooldown
      const lastWithdrawal = payoutTransactionRepo.findLastWithdrawal(userId);
      if (lastWithdrawal) {
        const lastTime = new Date(lastWithdrawal.createdAt);
        const cooldownEnd = new Date(lastTime.getTime() + 24 * 60 * 60 * 1000);
        if (now < cooldownEnd) {
          const error = new Error('Withdrawal restricted: 24-hour cooldown has not elapsed');
          error.code = 'COOLDOWN_ACTIVE';
          error.nextAllowedAt = cooldownEnd.toISOString();
          error.statusCode = 429;
          throw error;
        }
      }

      // Check balance
      const balance = balanceService.getWithdrawableBalance(userId);
      if (amount > balance) {
        const error = new Error(`Insufficient balance. Available: ₹${Math.round(balance * 100) / 100}`);
        error.code = 'INSUFFICIENT_BALANCE';
        error.availableBalance = Math.round(balance * 100) / 100;
        error.statusCode = 400;
        throw error;
      }

      // Create withdrawal transaction (negative amount — money going out)
      const txn = payoutTransactionRepo.create({
        userId,
        type: PayoutTransaction.TYPE.WITHDRAWAL,
        amount: -amount, // Negative: outflow
        status: PayoutTransaction.STATUS.COMPLETED,
        description: `Withdrawal of ₹${amount}`,
        createdAt: now.toISOString(),
      });

      const newBalance = balanceService.getWithdrawableBalance(userId);

      return {
        transactionId: txn.id,
        amount,
        status: 'completed',
        withdrawableBalance: Math.round(newBalance * 100) / 100,
      };
    } finally {
      release(); // Always release the lock
    }
  }
}

module.exports = new WithdrawalService();
