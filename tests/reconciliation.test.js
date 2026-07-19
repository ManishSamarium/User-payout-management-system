/**
 * Reconciliation Tests — idempotency, edge cases, correct payout calculation.
 */

const { resetDatabase } = require('./setup');
const userRepo = require('../src/repositories/UserRepository');
const saleRepo = require('../src/repositories/SaleRepository');
const advancePayoutService = require('../src/services/AdvancePayoutService');
const reconciliationService = require('../src/services/ReconciliationService');
const balanceService = require('../src/services/BalanceService');

describe('Reconciliation Service', () => {
  let user;

  beforeEach(() => {
    resetDatabase();
    user = userRepo.create({ id: 'user1', name: 'Test User' });
  });

  test('should approve a sale and calculate correct final payout', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // Advance = ₹10

    const result = reconciliationService.reconcile(sale.id, 'approved');

    expect(result.sale.status).toBe('approved');
    expect(result.sale.reconciledAt).not.toBeNull();
    expect(result.alreadyReconciled).toBe(false);
    expect(result.finalPayout.amount).toBe(90); // 100 - 10
    expect(result.finalPayout.advanceDeducted).toBe(10);
  });

  test('should reject a sale and create negative adjustment for advance', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts(); // Advance = ₹10

    const result = reconciliationService.reconcile(sale.id, 'rejected');

    expect(result.sale.status).toBe('rejected');
    expect(result.finalPayout.amount).toBe(-10); // Clawback
    expect(result.finalPayout.type).toBe('adjustment');
  });

  test('IDEMPOTENCY: reconciling an already-reconciled sale should be a no-op', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });
    advancePayoutService.processAdvancePayouts();

    // First reconciliation
    reconciliationService.reconcile(sale.id, 'approved');
    const balanceAfterFirst = balanceService.getWithdrawableBalance(user.id);

    // Second reconciliation — should be no-op
    const result = reconciliationService.reconcile(sale.id, 'approved');
    expect(result.alreadyReconciled).toBe(true);
    expect(result.message).toContain('already reconciled');

    // Balance should NOT change
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(balanceAfterFirst);
  });

  test('IDEMPOTENCY: reconciling same sale 3 times produces same result as once', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 40 });
    advancePayoutService.processAdvancePayouts();

    reconciliationService.reconcile(sale.id, 'approved');
    reconciliationService.reconcile(sale.id, 'approved');
    reconciliationService.reconcile(sale.id, 'approved');

    // Balance: advance ₹4 + final ₹36 = ₹40 (not ₹4 + ₹36×3)
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(40);
  });

  test('should handle reconciliation on a sale that never got an advance', () => {
    // Create sale but do NOT run advance job
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });

    // Approve without advance
    const result = reconciliationService.reconcile(sale.id, 'approved');

    expect(result.finalPayout.amount).toBe(100); // Full earnings, no advance to deduct
    expect(result.finalPayout.advanceDeducted).toBe(0);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(100);
  });

  test('should handle rejection on a sale that never got an advance', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });

    const result = reconciliationService.reconcile(sale.id, 'rejected');

    expect(result.finalPayout.type).toBe('no_adjustment');
    expect(result.finalPayout.amount).toBe(0);
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(0); // Nothing to claw back
  });

  test('should throw on invalid reconciliation status', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 100 });

    expect(() => {
      reconciliationService.reconcile(sale.id, 'invalid');
    }).toThrow('Invalid reconciliation status');
  });

  test('should throw on non-existent sale', () => {
    expect(() => {
      reconciliationService.reconcile('nonexistent', 'approved');
    }).toThrow('not found');
  });

  test('should handle sale with zero earnings correctly', () => {
    const sale = saleRepo.create({ id: 's1', userId: user.id, brand: 'A', earnings: 0 });
    advancePayoutService.processAdvancePayouts(); // Should skip (zero earnings)

    const result = reconciliationService.reconcile(sale.id, 'approved');

    expect(result.finalPayout.amount).toBe(0); // 0 - 0 = 0
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(0);
  });
});
