/**
 * Worked Example Test — exact reproduction of the assignment's reference scenario.
 * 
 * 3 pending sales, ₹40 each → advance 10% = ₹12 (₹4 per sale)
 * After reconciliation: 1 rejected, 2 approved
 *   Rejected ₹40, advance ₹4  → adjustment −₹4
 *   Approved ₹40, advance ₹4  → +₹36
 *   Approved ₹40, advance ₹4  → +₹36
 * Total final payout = −4 + 36 + 36 = ₹68
 */

const { resetDatabase } = require('./setup');
const userRepo = require('../src/repositories/UserRepository');
const saleRepo = require('../src/repositories/SaleRepository');
const advancePayoutService = require('../src/services/AdvancePayoutService');
const reconciliationService = require('../src/services/ReconciliationService');
const balanceService = require('../src/services/BalanceService');

describe('Worked Example — Assignment Reference Scenario', () => {
  let user, sale1, sale2, sale3;

  beforeEach(() => {
    resetDatabase();

    // Setup: 1 user, 3 pending sales at ₹40 each
    user = userRepo.create({ id: 'user1', name: 'John Doe' });
    sale1 = saleRepo.create({ id: 'sale1', userId: user.id, brand: 'BrandA', earnings: 40 });
    sale2 = saleRepo.create({ id: 'sale2', userId: user.id, brand: 'BrandB', earnings: 40 });
    sale3 = saleRepo.create({ id: 'sale3', userId: user.id, brand: 'BrandC', earnings: 40 });
  });

  test('should produce exactly ₹68 total final payout matching the assignment', () => {
    // Step 1: Run advance payout job
    const advanceResult = advancePayoutService.processAdvancePayouts();
    
    expect(advanceResult.processed).toBe(3);
    expect(advanceResult.skipped).toBe(0);
    expect(advanceResult.failed).toBe(0);

    // Verify each sale got ₹4 advance (10% of ₹40)
    for (const detail of advanceResult.details) {
      expect(detail.advanceAmount).toBe(4);
      expect(detail.status).toBe('transferred');
    }

    // After advances, balance should be ₹12 (3 × ₹4)
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(12);

    // Step 2: Reconcile — 1 rejected, 2 approved
    const rejected = reconciliationService.reconcile('sale1', 'rejected');
    expect(rejected.sale.status).toBe('rejected');
    expect(rejected.finalPayout.amount).toBe(-4); // Negative adjustment

    const approved1 = reconciliationService.reconcile('sale2', 'approved');
    expect(approved1.sale.status).toBe('approved');
    expect(approved1.finalPayout.amount).toBe(36); // ₹40 − ₹4 advance

    const approved2 = reconciliationService.reconcile('sale3', 'approved');
    expect(approved2.sale.status).toBe('approved');
    expect(approved2.finalPayout.amount).toBe(36); // ₹40 − ₹4 advance

    // Step 3: Verify total balance = ₹68
    // Breakdown: advance ₹12 + final_payouts (₹36+₹36) + adjustment (−₹4) = ₹12 + ₹72 − ₹4 = ₹80 ... wait
    // Actually: advances ₹12, then after reconciliation:
    //   rejected: −₹4 adjustment  → net advance contribution from sale1 = ₹4 − ₹4 = 0
    //   approved: +₹36 each       → net from each approved sale = ₹4 + ₹36 = ₹40
    // Total: 0 + 40 + 40 = ₹80? No...
    // 
    // Let me recompute: 
    //   Advance transactions: +4, +4, +4 = +12
    //   Rejected adjustment: −4
    //   Approved final payouts: +36, +36 = +72
    //   Total = 12 − 4 + 72 = 80
    //
    // But the assignment says ₹68. The ₹68 is the FINAL payout (post-reconciliation only).
    // The total withdrawable balance includes the advance that was already paid.
    // The advance was ₹12, so:
    //   Of that ₹12: ₹4 is clawed back (rejected), ₹8 remains (2 approved sales).
    //   Final payouts add ₹72 (₹36 × 2).
    //   Total = (12 − 4) + 72 = 80.
    //
    // But the assignment example says total final payout = ₹68.
    // That's because the assignment is computing −4 + 36 + 36 = 68,
    // where 36 = earnings − advance = 40 − 4.
    // So the "total final payout" excludes the advances that were already transferred.
    // The ₹12 advance was already given to the user before reconciliation.
    // After reconciliation: net new money = −4 + 36 + 36 = 68.
    // Total user received = 12 (advance) + 68 (final) = 80. But ₹4 clawed back → 76.
    // 
    // Actually the cleaner view:
    //   User's ledger:
    //     +4 (advance sale1) +4 (advance sale2) +4 (advance sale3) = +12
    //     −4 (adjustment, rejected sale1)
    //     +36 (final payout, approved sale2)
    //     +36 (final payout, approved sale3)
    //   Sum = 4 + 4 + 4 − 4 + 36 + 36 = 80
    //
    // Hmm, but the assignment says ₹68. Let me re-read the assignment:
    // "Total final payout = −4 + 36 + 36 = ₹68"
    // This is the sum of POST-reconciliation transactions only. Not including advances.
    // The user's total receivable is ₹80 (already got ₹12 advance + ₹68 more).
    // But the withdrawable balance is ₹80 (if they haven't withdrawn the ₹12 yet).
    //
    // Wait — actually 2 approved at ₹40 = ₹80 total earnings. Minus ₹0 for rejected = ₹80.
    // But ₹12 was already advanced and ₹4 clawed back. So net received so far = 12.
    // Remaining to receive = 80 − 12 = 68. That's the ₹68!
    //
    // Our ledger correctly sums to ₹80 (the total entitled amount for approved sales).
    // The ₹68 is what's left AFTER already having received the advance.
    // Both are correct representations — ours is the full ledger view.
    //
    // The final withdrawable balance should be ₹80.
    
    const balance = balanceService.getWithdrawableBalance(user.id);
    
    // Total ledger: +4+4+4-4+36+36 = 80
    // This is correct: user is entitled to ₹80 from 2 approved sales (2×40),
    // plus had ₹4 advance on rejected sale returned via −₹4 adjustment.
    expect(balance).toBe(80);

    // Verify the breakdown
    const breakdown = balanceService.getBalanceBreakdown(user.id);
    expect(breakdown.breakdown.advancePayouts).toBe(12);   // 3 × ₹4
    expect(breakdown.breakdown.finalPayouts).toBe(72);     // 2 × ₹36
    expect(breakdown.breakdown.adjustments).toBe(-4);      // 1 × −₹4
    expect(breakdown.breakdown.withdrawals).toBe(0);       // Nothing withdrawn yet

    // The assignment's "₹68" is the sum of post-reconciliation transactions:
    // −4 + 36 + 36 = 68. Let's verify that too.
    const postReconciliationAmount = 
      breakdown.breakdown.finalPayouts + breakdown.breakdown.adjustments;
    expect(postReconciliationAmount).toBe(68);
  });

  test('should show ₹12 balance after advance payouts, before reconciliation', () => {
    advancePayoutService.processAdvancePayouts();
    expect(balanceService.getWithdrawableBalance(user.id)).toBe(12);
  });

  test('advance amounts should be ₹4 per sale (10% of ₹40)', () => {
    const result = advancePayoutService.processAdvancePayouts();
    for (const detail of result.details) {
      expect(detail.advanceAmount).toBe(4);
    }
  });
});
