const saleRepo = require('../repositories/SaleRepository');
const advancePayoutRepo = require('../repositories/AdvancePayoutRepository');
const payoutTransactionRepo = require('../repositories/PayoutTransactionRepository');
const Sale = require('../models/Sale');
const AdvancePayout = require('../models/AdvancePayout');
const PayoutTransaction = require('../models/PayoutTransaction');

/**
 * AdvancePayoutService — processes advance payouts for pending sales.
 * 
 * Business rules:
 * 1. Each pending sale is eligible for ONE advance payout of 10% of earnings.
 * 2. Zero-earnings sales are skipped (no advance on ₹0).
 * 3. Idempotency is enforced by UNIQUE constraint on AdvancePayout.saleId.
 * 4. Running this job multiple times or concurrently is safe.
 */
class AdvancePayoutService {
  /**
   * Process advance payouts for all eligible pending sales.
   * @returns {object} Summary with processed/skipped/failed counts and details
   */
  processAdvancePayouts() {
    const pendingSales = saleRepo.findPending();
    const results = {
      processed: 0,
      skipped: 0,
      failed: 0,
      details: [],
    };

    for (const sale of pendingSales) {
      // Skip zero-earnings sales — no meaningful advance
      if (sale.earnings === 0) {
        results.skipped++;
        results.details.push({
          saleId: sale.id,
          reason: 'zero_earnings',
          status: 'skipped',
        });
        continue;
      }

      const advanceAmount = Math.round(sale.earnings * 0.10 * 100) / 100; // 10%, rounded to 2 dp

      try {
        // Attempt to create advance payout row.
        // If a UNIQUE constraint violation occurs, this sale already has an advance.
        const advancePayout = advancePayoutRepo.create({
          saleId: sale.id,
          userId: sale.userId,
          amount: advanceAmount,
          status: AdvancePayout.STATUS.TRANSFERRED, // Simulate immediate transfer success
        });

        // Create the corresponding ledger entry
        payoutTransactionRepo.create({
          userId: sale.userId,
          type: PayoutTransaction.TYPE.ADVANCE,
          referenceId: sale.id,
          referenceType: 'sale',
          amount: advanceAmount,
          status: PayoutTransaction.STATUS.COMPLETED,
          description: `Advance payout (10%) for sale ${sale.id}`,
        });

        results.processed++;
        results.details.push({
          saleId: sale.id,
          advancePayoutId: advancePayout.id,
          advanceAmount,
          status: 'transferred',
        });
      } catch (err) {
        if (err.message.includes('UNIQUE constraint violation')) {
          // Sale already has an advance — expected on re-runs. Not an error.
          results.skipped++;
          results.details.push({
            saleId: sale.id,
            reason: 'already_has_advance',
            status: 'skipped',
          });
        } else {
          // Unexpected error
          results.failed++;
          results.details.push({
            saleId: sale.id,
            error: err.message,
            status: 'failed',
          });
        }
      }
    }

    return results;
  }

  /**
   * Process advance payout for a single sale (used in targeted scenarios).
   * @param {string} saleId
   * @returns {object} Result of the advance payout attempt
   */
  processAdvanceForSale(saleId) {
    const sale = saleRepo.findById(saleId);
    if (!sale) throw new Error(`Sale ${saleId} not found`);
    if (sale.status !== Sale.STATUS.PENDING) {
      return { saleId, status: 'skipped', reason: 'sale_not_pending' };
    }
    if (sale.earnings === 0) {
      return { saleId, status: 'skipped', reason: 'zero_earnings' };
    }

    const advanceAmount = Math.round(sale.earnings * 0.10 * 100) / 100;

    try {
      const advancePayout = advancePayoutRepo.create({
        saleId: sale.id,
        userId: sale.userId,
        amount: advanceAmount,
        status: AdvancePayout.STATUS.TRANSFERRED,
      });

      payoutTransactionRepo.create({
        userId: sale.userId,
        type: PayoutTransaction.TYPE.ADVANCE,
        referenceId: sale.id,
        referenceType: 'sale',
        amount: advanceAmount,
        status: PayoutTransaction.STATUS.COMPLETED,
        description: `Advance payout (10%) for sale ${sale.id}`,
      });

      return { saleId, advancePayoutId: advancePayout.id, advanceAmount, status: 'transferred' };
    } catch (err) {
      if (err.message.includes('UNIQUE constraint violation')) {
        return { saleId, status: 'skipped', reason: 'already_has_advance' };
      }
      throw err;
    }
  }
}

module.exports = new AdvancePayoutService();
