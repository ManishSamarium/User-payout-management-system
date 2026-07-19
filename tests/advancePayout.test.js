/**
 * Advance Payout Tests — idempotency, concurrency safety, edge cases.
 */

const { resetDatabase } = require('./setup');
const userRepo = require('../src/repositories/UserRepository');
const saleRepo = require('../src/repositories/SaleRepository');
const advancePayoutRepo = require('../src/repositories/AdvancePayoutRepository');
const advancePayoutService = require('../src/services/AdvancePayoutService');
const balanceService = require('../src/services/BalanceService');

describe('Advance Payout Service', () => {
  let user;

  beforeEach(() => {
    resetDatabase();
    user = userRepo.create({ id: 'user1', name: 'Test User' });
  });

  test('should process advance payouts for all pending sales', () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 100 });
    saleRepo.create({ userId: user.id, brand: 'B', earnings: 200 });

    const result = advancePayoutService.processAdvancePayouts();

    expect(result.processed).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.details).toHaveLength(2);
  });

  test('should calculate 10% advance correctly', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 250 });

    const result = advancePayoutService.processAdvancePayouts();

    expect(result.details[0].advanceAmount).toBe(25); // 10% of 250
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(25);
  });

  test('IDEMPOTENCY: running advance job twice should NOT create duplicate payouts', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    saleRepo.create({ id: 's2', userId: user.id, brand: 'B', earnings: 200 });

    // First run
    const run1 = advancePayoutService.processAdvancePayouts();
    expect(run1.processed).toBe(2);
    expect(run1.skipped).toBe(0);

    // Second run — should skip all (already have advances)
    const run2 = advancePayoutService.processAdvancePayouts();
    expect(run2.processed).toBe(0);
    expect(run2.skipped).toBe(2);

    // Balance should be same as after first run: 10 + 20 = 30
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(30);

    // Only 2 advance payout records should exist (not 4)
    const advances = advancePayoutRepo.findByUserId(user.id);
    expect(advances).toHaveLength(2);
  });

  test('IDEMPOTENCY: running job 5 times produces same result as running once', () => {
    saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 40 });

    for (let i = 0; i < 5; i++) {
      advancePayoutService.processAdvancePayouts();
    }

    // Only 1 advance, balance = ₹4
    const advances = advancePayoutRepo.findByUserId(user.id);
    expect(advances).toHaveLength(1);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(4);
  });

  test('should skip zero-earnings sales', () => {
    saleRepo.create({ userId: user.id, brand: 'A', earnings: 0 });
    saleRepo.create({ userId: user.id, brand: 'B', earnings: 50 });

    const result = advancePayoutService.processAdvancePayouts();

    expect(result.processed).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.details[0].reason).toBe('zero_earnings');
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(5);
  });

  test('should handle zero pending sales gracefully', () => {
    const result = advancePayoutService.processAdvancePayouts();

    expect(result.processed).toBe(0);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.details).toHaveLength(0);
  });

  test('processAdvanceForSale should work for a single sale', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 80 });

    const result = advancePayoutService.processAdvanceForSale(sale.id);

    expect(result.advanceAmount).toBe(8); // 10% of 80
    expect(result.status).toBe('transferred');
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(8);
  });

  test('processAdvanceForSale should skip if sale already has advance', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 80 });

    advancePayoutService.processAdvanceForSale(sale.id);
    const result = advancePayoutService.processAdvanceForSale(sale.id);

    expect(result.status).toBe('skipped');
    expect(result.reason).toBe('already_has_advance');
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(8); // Not 16
  });

  test('UNIQUE constraint prevents two advances for same sale at DB level', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });

    // First advance
    advancePayoutRepo.create({
      saleId: sale.id,
      userId: user.id,
      amount: 10,
      status: 'transferred',
    });

    // Direct attempt to insert another — should throw
    expect(() => {
      advancePayoutRepo.create({
        saleId: sale.id,
        userId: user.id,
        amount: 10,
        status: 'transferred',
      });
    }).toThrow('UNIQUE constraint violation');
  });
});
