const payoutTransactionRepo = require('../repositories/PayoutTransactionRepository');
const PayoutTransaction = require('../models/PayoutTransaction');

/**
 * BalanceService — derives the user's withdrawable balance from the immutable ledger.
 * 
 * Balance = SUM(amount) of all COMPLETED transactions.
 * This is the source of truth — no mutable balance field exists.
 */
class BalanceService {
  /**
   * Calculate the user's current withdrawable balance.
   * @param {string} userId
   * @returns {number} Withdrawable balance (can be negative)
   */
  getWithdrawableBalance(userId) {
    const transactions = payoutTransactionRepo.findCompletedByUserId(userId);
    return transactions.reduce((sum, txn) => sum + txn.amount, 0);
  }

  /**
   * Get a detailed breakdown of the user's balance by transaction type.
   * @param {string} userId
   * @returns {object} Breakdown with balance and per-type totals
   */
  getBalanceBreakdown(userId) {
    const transactions = payoutTransactionRepo.findCompletedByUserId(userId);

    const breakdown = {
      advancePayouts: 0,
      finalPayouts: 0,
      adjustments: 0,
      recoveryCredits: 0,
      withdrawals: 0,
    };

    for (const txn of transactions) {
      switch (txn.type) {
        case PayoutTransaction.TYPE.ADVANCE:
          breakdown.advancePayouts += txn.amount;
          break;
        case PayoutTransaction.TYPE.FINAL_PAYOUT:
          breakdown.finalPayouts += txn.amount;
          break;
        case PayoutTransaction.TYPE.ADJUSTMENT:
          breakdown.adjustments += txn.amount;
          break;
        case PayoutTransaction.TYPE.RECOVERY_CREDIT:
          breakdown.recoveryCredits += txn.amount;
          break;
        case PayoutTransaction.TYPE.WITHDRAWAL:
          breakdown.withdrawals += txn.amount;
          break;
      }
    }

    const withdrawableBalance = Object.values(breakdown).reduce((s, v) => s + v, 0);

    const lastWithdrawal = payoutTransactionRepo.findLastWithdrawal(userId);

    return {
      userId,
      withdrawableBalance: Math.round(withdrawableBalance * 100) / 100,
      breakdown,
      lastWithdrawalAt: lastWithdrawal ? lastWithdrawal.createdAt : null,
    };
  }

  /**
   * Get all transactions for a user (full ledger).
   * @param {string} userId
   * @returns {Array<object>}
   */
  getTransactions(userId) {
    return payoutTransactionRepo.findByUserId(userId);
  }
}

module.exports = new BalanceService();
