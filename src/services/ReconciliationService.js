const saleRepo = require('../repositories/SaleRepository');
const advancePayoutRepo = require('../repositories/AdvancePayoutRepository');
const payoutTransactionRepo = require('../repositories/PayoutTransactionRepository');
const Sale = require('../models/Sale');
const PayoutTransaction = require('../models/PayoutTransaction');

/**
 * ReconciliationService — handles admin reconciliation of sales.
 * 
 * Business rules:
 * 1. A pending sale can be approved or rejected.
 * 2. Reconciling an already-reconciled sale is a no-op (idempotent).
 * 3. On approval: final payout = earnings − advance already paid.
 * 4. On rejection: the advance becomes a negative adjustment (clawback).
 * 5. If no advance was paid (sale was ineligible), approved → full earnings, rejected → no adjustment.
 */
class ReconciliationService {
  /**
   * Reconcile a sale to approved or rejected.
   * @param {string} saleId
   * @param {string} newStatus - 'approved' or 'rejected'
   * @returns {object} Reconciliation result
   * @throws {Error} If sale not found or invalid status
   */
  reconcile(saleId, newStatus) {
    const sale = saleRepo.findById(saleId);
    if (!sale) {
      throw new Error(`Sale ${saleId} not found`);
    }

    // Validate the target status
    if (![Sale.STATUS.APPROVED, Sale.STATUS.REJECTED].includes(newStatus)) {
      throw new Error(`Invalid reconciliation status: ${newStatus}. Must be "approved" or "rejected".`);
    }

    // Idempotency: already reconciled → no-op
    if (sale.reconciledAt !== null) {
      return {
        sale,
        alreadyReconciled: true,
        message: `Sale ${saleId} was already reconciled to "${sale.status}" at ${sale.reconciledAt}`,
      };
    }

    // Check if sale status allows this transition
    const saleModel = new Sale(sale);
    if (!saleModel.canTransitionTo(newStatus)) {
      throw new Error(`Cannot transition sale from "${sale.status}" to "${newStatus}"`);
    }

    // Update sale status and set reconciledAt
    const now = new Date().toISOString();
    const updatedSale = saleRepo.update(saleId, {
      status: newStatus,
      reconciledAt: now,
    });

    // Look up any advance payout for this sale
    const advance = advancePayoutRepo.findBySaleId(saleId);
    const advanceAmount = advance ? advance.amount : 0;

    let transactionResult;

    if (newStatus === Sale.STATUS.APPROVED) {
      // Final payout = earnings - advance already paid
      const finalAmount = Math.round((sale.earnings - advanceAmount) * 100) / 100;

      const txn = payoutTransactionRepo.create({
        userId: sale.userId,
        type: PayoutTransaction.TYPE.FINAL_PAYOUT,
        referenceId: saleId,
        referenceType: 'sale',
        amount: finalAmount,
        status: PayoutTransaction.STATUS.COMPLETED,
        description: `Final payout for approved sale ${saleId} (earnings ₹${sale.earnings} − advance ₹${advanceAmount})`,
      });

      transactionResult = {
        type: 'final_payout',
        amount: finalAmount,
        advanceDeducted: advanceAmount,
        transactionId: txn.id,
      };
    } else {
      // Rejected: the advance that was paid becomes a negative adjustment
      if (advanceAmount > 0) {
        const txn = payoutTransactionRepo.create({
          userId: sale.userId,
          type: PayoutTransaction.TYPE.ADJUSTMENT,
          referenceId: saleId,
          referenceType: 'sale',
          amount: -advanceAmount, // Negative — clawing back the unearned advance
          status: PayoutTransaction.STATUS.COMPLETED,
          description: `Negative adjustment for rejected sale ${saleId} (advance ₹${advanceAmount} clawed back)`,
        });

        transactionResult = {
          type: 'adjustment',
          amount: -advanceAmount,
          transactionId: txn.id,
        };
      } else {
        // No advance was paid, nothing to adjust
        transactionResult = {
          type: 'no_adjustment',
          amount: 0,
          reason: 'no_advance_was_paid',
        };
      }
    }

    return {
      sale: updatedSale,
      alreadyReconciled: false,
      finalPayout: transactionResult,
    };
  }
}

module.exports = new ReconciliationService();
