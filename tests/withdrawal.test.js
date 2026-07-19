/**
 * Withdrawal Tests — 24h cooldown, balance validation, concurrency.
 */

const { resetDatabase } = require('./setup');
const userRepo = require('../src/repositories/UserRepository');
const saleRepo = require('../src/repositories/SaleRepository');
const advancePayoutService = require('../src/services/AdvancePayoutService');
const reconciliationService = require('../src/services/ReconciliationService');
const withdrawalService = require('../src/services/WithdrawalService');
const balanceService = require('../src/services/BalanceService');

describe('Withdrawal Service', () => {
  let user;

  beforeEach(() => {
    resetDatabase();
    user = userRepo.create({ id: 'user1', name: 'Test User' });
  });

  test('should allow withdrawal when balance is sufficient', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹10

    const result = await withdrawalService.withdraw(user.id, 10);

    expect(result.status).toBe('completed');
    expect(result.amount).toBe(10);
    expect(result.withdrawableBalance).toBe(0);
  });

  test('should reject withdrawal when balance is insufficient', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹10

    await expect(
      withdrawalService.withdraw(user.id, 20) // Trying to withdraw ₹20 from ₹10
    ).rejects.toThrow('Insufficient balance');
  });

  test('should enforce 24h cooldown between withdrawals', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 1000 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹100

    const now = new Date('2025-01-01T10:00:00Z');

    // First withdrawal succeeds
    await withdrawalService.withdraw(user.id, 10, now);

    // Second withdrawal 1 hour later — should fail
    const oneHourLater = new Date('2025-01-01T11:00:00Z');
    await expect(
      withdrawalService.withdraw(user.id, 10, oneHourLater)
    ).rejects.toThrow('24-hour cooldown');

    // 23 hours later — still should fail
    const twentyThreeHoursLater = new Date('2025-01-02T09:00:00Z');
    await expect(
      withdrawalService.withdraw(user.id, 10, twentyThreeHoursLater)
    ).rejects.toThrow('24-hour cooldown');
  });

  test('should allow withdrawal after 24h cooldown expires', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 1000 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹100

    const now = new Date('2025-01-01T10:00:00Z');
    await withdrawalService.withdraw(user.id, 10, now);

    // 24 hours and 1 second later — should succeed
    const dayLater = new Date('2025-01-02T10:00:01Z');
    const result = await withdrawalService.withdraw(user.id, 10, dayLater);
    expect(result.status).toBe('completed');
  });

  test('should reject zero or negative withdrawal amounts', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts();

    await expect(
      withdrawalService.withdraw(user.id, 0)
    ).rejects.toThrow('positive number');

    await expect(
      withdrawalService.withdraw(user.id, -10)
    ).rejects.toThrow('positive number');
  });

  test('should reject withdrawal for non-existent user', async () => {
    await expect(
      withdrawalService.withdraw('nonexistent', 10)
    ).rejects.toThrow('not found');
  });

  test('concurrent withdrawals: only one should succeed when balance is limited', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // Balance = ₹10

    // Launch two concurrent withdrawals for ₹10 each
    const results = await Promise.allSettled([
      withdrawalService.withdraw(user.id, 10),
      withdrawalService.withdraw(user.id, 10),
    ]);

    const succeeded = results.filter(r => r.status === 'fulfilled');
    const failed = results.filter(r => r.status === 'rejected');

    // First should succeed, second should fail (either insufficient balance or 24h cooldown)
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    // Balance should be 0 (only one ₹10 withdrawal)
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(0);
  });

  test('should track withdrawal in transaction ledger', async () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts();

    await withdrawalService.withdraw(user.id, 5);

    const transactions = balanceService.getTransactions(user.id);
    const withdrawals = transactions.filter(t => t.type === 'withdrawal');

    expect(withdrawals).toHaveLength(1);
    expect(withdrawals[0].amount).toBe(-5); // Negative — outflow
    expect(withdrawals[0].status).toBe('completed');
  });
});
