/**
 * Edge Case Tests — comprehensive coverage of all documented edge cases.
 */

const { resetDatabase } = require('./setup');
const userRepo = require('../src/repositories/UserRepository');
const saleRepo = require('../src/repositories/SaleRepository');
const advancePayoutService = require('../src/services/AdvancePayoutService');
const reconciliationService = require('../src/services/ReconciliationService');
const withdrawalService = require('../src/services/WithdrawalService');
const recoveryService = require('../src/services/RecoveryService');
const balanceService = require('../src/services/BalanceService');

describe('Edge Cases', () => {
  let user;

  beforeEach(() => {
    resetDatabase();
    user = userRepo.create({ id: 'user1', name: 'Test User' });
  });

  // ─── Edge Case 1: Advance job runs twice on same pending sale ──────────
  test('EC1: advance job runs twice — no duplicate payout', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });

    const run1 = advancePayoutService.processAdvancePayouts();
    const run2 = advancePayoutService.processAdvancePayouts();

    expect(run1.processed).toBe(1);
    expect(run2.processed).toBe(0);
    expect(run2.skipped).toBe(1);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(10); // Not 20
  });

  // ─── Edge Case 2: Reconciliation on sale without advance ───────────────
  test('EC2: reconciliation on sale that never got an advance — approved', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    // Do NOT run advance job

    const result = reconciliationService.reconcile(sale.id, 'approved');

    expect(result.finalPayout.amount).toBe(100); // Full earnings
    expect(result.finalPayout.advanceDeducted).toBe(0);
  });

  test('EC2b: reconciliation on sale that never got an advance — rejected', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });

    const result = reconciliationService.reconcile(sale.id, 'rejected');

    expect(result.finalPayout.type).toBe('no_adjustment');
    expect(result.finalPayout.amount).toBe(0);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(0);
  });

  // ─── Edge Case 3: Reconciliation runs twice on same sale ───────────────
  test('EC3: reconciliation runs twice — second is no-op', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts();

    reconciliationService.reconcile(sale.id, 'approved');
    const balanceBefore = balanceService.getWithdrawableBalance(user.id);

    const result = reconciliationService.reconcile(sale.id, 'approved');
    expect(result.alreadyReconciled).toBe(true);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(balanceBefore);
  });

  // ─── Edge Case 4: Sale earnings = 0 ───────────────────────────────────
  test('EC4: sale with zero earnings — handled gracefully', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 0 });

    const advResult = advancePayoutService.processAdvancePayouts();
    expect(advResult.skipped).toBe(1); // Zero earnings skipped

    const reconResult = reconciliationService.reconcile('s1', 'approved');
    expect(reconResult.finalPayout.amount).toBe(0);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(0);
  });

  // ─── Edge Case 5: User has zero pending sales ─────────────────────────
  test('EC5: zero pending sales — advance job runs clean', () => {
    const result = advancePayoutService.processAdvancePayouts();

    expect(result.processed).toBe(0);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
  });

  // ─── Edge Case 6: Withdrawal before 24h elapsed ───────────────────────
  test('EC6: withdrawal before 24h — blocked', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 1000 });
    advancePayoutService.processAdvancePayouts();

    const now = new Date('2025-01-01T12:00:00Z');
    await withdrawalService.withdraw(user.id, 10, now);

    const twoHoursLater = new Date('2025-01-01T14:00:00Z');
    await expect(
      withdrawalService.withdraw(user.id, 10, twoHoursLater)
    ).rejects.toThrow('24-hour cooldown');
  });

  // ─── Edge Case 7: Payout fails after initiated ────────────────────────
  test('EC7: payout fails after initiated — money not lost', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // ₹10 advance

    const balanceBefore = balanceService.getWithdrawableBalance(user.id); // ₹10

    const txns = balanceService.getTransactions(user.id);
    const advanceTxn = txns.find(t => t.type === 'advance');
    recoveryService.markTransactionFailed(advanceTxn.id, 'bank_error');

    const balanceAfter = balanceService.getWithdrawableBalance(user.id);
    expect(balanceAfter).toBe(balanceBefore); // Money preserved
  });

  // ─── Edge Case 8: Negative balance from rejected advances ─────────────
  test('EC8: negative balance — user cannot withdraw', async () => {
    // Create 3 sales
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 40 });
    saleRepo.create({ id: 's2', userId: user.id, brand: 'B', earnings: 40 });
    saleRepo.create({ id: 's3', userId: user.id, brand: 'C', earnings: 40 });

    advancePayoutService.processAdvancePayouts(); // ₹12 total advance

    // User withdraws the ₹12 advance
    await withdrawalService.withdraw(user.id, 12);

    // All 3 sales get rejected — ₹12 adjustment
    reconciliationService.reconcile('s1', 'rejected'); // −₹4
    reconciliationService.reconcile('s2', 'rejected'); // −₹4
    reconciliationService.reconcile('s3', 'rejected'); // −₹4

    // Balance: ₹12 (advance) − ₹12 (withdrawal) − ₹12 (adjustments) = −₹12
    const balance = balanceService.getWithdrawableBalance(user.id);
    expect(balance).toBe(-12);

    // Cannot withdraw with negative balance
    await expect(
      withdrawalService.withdraw(user.id, 1, new Date('2030-01-01'))
    ).rejects.toThrow('Insufficient balance');
  });

  // ─── Edge Case 9: Concurrent withdrawal (double-submit) ───────────────
  test('EC9: concurrent withdrawal — only one succeeds', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 500 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹50

    const results = await Promise.allSettled([
      withdrawalService.withdraw(user.id, 50),
      withdrawalService.withdraw(user.id, 50),
    ]);

    const succeeded = results.filter(r => r.status === 'fulfilled');
    const failed = results.filter(r => r.status === 'rejected');

    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(0);
  });

  // ─── Additional: Recovery credit does NOT reset 24h timer ──────────────
  test('recovery credit does not reset 24h withdrawal timer', async () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 1000 });
    advancePayoutService.processAdvancePayouts(); // ₹100 advance

    const withdrawTime = new Date('2025-01-01T10:00:00Z');
    await withdrawalService.withdraw(user.id, 50, withdrawTime);

    // 12 hours later, a recovery credit comes in
    const txns = balanceService.getTransactions(user.id);
    const advanceTxn = txns.find(t => t.type === 'advance');
    recoveryService.markTransactionFailed(advanceTxn.id, 'failed');

    // Try to withdraw 6 hours after the recovery (18h after last real withdrawal)
    const eighteenHoursLater = new Date('2025-01-02T04:00:00Z');
    await expect(
      withdrawalService.withdraw(user.id, 10, eighteenHoursLater)
    ).rejects.toThrow('24-hour cooldown');

    // Should work at 24h+1s after original withdrawal
    const dayLater = new Date('2025-01-02T10:00:01Z');
    const result = await withdrawalService.withdraw(user.id, 10, dayLater);
    expect(result.status).toBe('completed');
  });

  // ─── Multiple users don't interfere ────────────────────────────────────
  test('separate users have independent balances and cooldowns', async () => {
    const user2 = userRepo.create({ id: 'user2', name: 'User 2' });

    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    saleRepo.create({ userId: user2.id, brand: 'B', earnings: 200 });

    advancePayoutService.processAdvancePayouts();

    expect(balanceService.getWithdrawableBalance(user.id)).toBe(10);
    expect(balanceService.getWithdrawableBalance(user2.id)).toBe(20);

    // User1 withdraws — should not affect user2
    await withdrawalService.withdraw(user.id, 5);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(5);
    expect(balanceService.getWithdrawableBalance(user2.id)).toBe(20);

    // User2 can still withdraw (no shared cooldown)
    const result = await withdrawalService.withdraw(user2.id, 10);
    expect(result.status).toBe('completed');
  });
});
