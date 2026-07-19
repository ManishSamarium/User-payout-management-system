/**
 * Recovery Tests — failed payout recovery, idempotency, ledger correctness.
 */

const { resetDatabase } = require('./setup');
const userRepo = require('../src/repositories/UserRepository');
const saleRepo = require('../src/repositories/SaleRepository');
const advancePayoutService = require('../src/services/AdvancePayoutService');
const recoveryService = require('../src/services/RecoveryService');
const balanceService = require('../src/services/BalanceService');
const payoutTransactionRepo = require('../src/repositories/PayoutTransactionRepository');

describe('Recovery Service', () => {
  let user;

  beforeEach(() => {
    resetDatabase();
    user = userRepo.create({ id: 'user1', name: 'Test User' });
  });

  test('should recover a failed advance payout by crediting amount back', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹10

    // Find the advance transaction
    const transactions = balanceService.getTransactions(user.id);
    const advanceTxn = transactions.find(t => t.type === 'advance');

    // Mark it as failed
    const result = recoveryService.markTransactionFailed(advanceTxn.id, 'bank_transfer_failed');

    expect(result.alreadyRecovered).toBe(false);
    expect(result.originalTransaction.status).toBe('failed');
    expect(result.recoveryTransaction.type).toBe('recovery_credit');
    expect(result.recoveryTransaction.amount).toBe(10); // Same amount credited back
    expect(result.recoveryTransaction.status).toBe('completed');

    // Balance: original advance is now failed (doesn't count) + recovery credit ₹10
    // Net: the failed transaction doesn't contribute to balance (it's failed, not completed)
    // Recovery credit: +₹10 (completed)
    // But the original advance was completed and is now failed...
    // Actually the original advance was completed → we mark it failed → it no longer counts in balance
    // Then we add a recovery credit of ₹10 → balance is still ₹10
    // This is correct: money that was "in transit" and failed comes back
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(10);
  });

  test('IDEMPOTENCY: marking same transaction failed twice should not double-credit', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts();

    const transactions = balanceService.getTransactions(user.id);
    const advanceTxn = transactions.find(t => t.type === 'advance');

    // First recovery
    recoveryService.markTransactionFailed(advanceTxn.id, 'failed');

    // Second recovery — should be no-op
    const result = recoveryService.markTransactionFailed(advanceTxn.id, 'failed');
    expect(result.alreadyRecovered).toBe(true);

    // Balance should still be ₹10, not ₹20
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(10);
  });

  test('should throw for non-existent transaction', () => {
    expect(() => {
      recoveryService.markTransactionFailed('nonexistent', 'test');
    }).toThrow('not found');
  });

  test('recovery credit should appear in transaction ledger', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 50 });
    advancePayoutService.processAdvancePayouts();

    const transactions = balanceService.getTransactions(user.id);
    const advanceTxn = transactions.find(t => t.type === 'advance');

    recoveryService.markTransactionFailed(advanceTxn.id, 'network_error');

    const allTxns = balanceService.getTransactions(user.id);
    const recoveryCreditTxns = allTxns.filter(t => t.type === 'recovery_credit');

    expect(recoveryCreditTxns).toHaveLength(1);
    expect(recoveryCreditTxns[0].amount).toBe(5);
    expect(recoveryCreditTxns[0].referenceId).toBe(advanceTxn.id);
  });

  test('should not lose money when payout fails after being initiated', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 200 });
    advancePayoutService.processAdvancePayouts(); // Advance = ₹20, balance = ₹20

    const initialBalance = balanceService.getWithdrawableBalance(user.id);
    expect(initialBalance).toBe(20);

    // Simulate failure
    const transactions = balanceService.getTransactions(user.id);
    const advanceTxn = transactions.find(t => t.type === 'advance');
    recoveryService.markTransactionFailed(advanceTxn.id, 'bank_rejected');

    // Balance should be preserved — failed advance removed, recovery credit added
    const finalBalance = balanceService.getWithdrawableBalance(user.id);
    expect(finalBalance).toBe(20); // No money lost
  });
});
