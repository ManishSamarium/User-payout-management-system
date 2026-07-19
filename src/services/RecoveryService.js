const payoutTransactionRepo = require('../repositories/PayoutTransactionRepository');
const advancePayoutRepo = require('../repositories/AdvancePayoutRepository');
const PayoutTransaction = require('../models/PayoutTransaction');
const AdvancePayout = require('../models/AdvancePayout');

/**
 * RecoveryService — handles failed/cancelled payout recovery.
 * 
 * When a payout transaction transitions to failed/cancelled AFTER being initiated,
 * the amount must be credited back to the user's withdrawable balance.
 * 
 * Business rules:
 * 1. Only transactions in 'initiated' or 'completed' status can be marked as failed.
 *    (We also handle 'completed' → 'failed' for the scenario where a bank transfer
 *    was thought to succeed but later gets reversed.)
 * 2. Recovery creates a positive recovery_credit transaction for the same amount.
 * 3. Recovery is idempotent: marking an already-failed transaction as failed again is a no-op.
 * 4. If the original was an advance payout, the AdvancePayout record is also updated.
 * 5. Recovery credits do NOT reset the 24h withdrawal timer (design decision in LLD).
 */
class RecoveryService {
  /**
   * Mark a payout transaction as failed and create a recovery credit.
   * @param {string} transactionId - The transaction to mark as failed
   * @param {string} [reason] - Reason for failure
   * @returns {object} Recovery result
   */
  markTransactionFailed(transactionId, reason = 'unspecified') {
    const txn = payoutTransactionRepo.findById(transactionId);
    if (!txn) {
      throw new Error(`Transaction ${transactionId} not found`);
    }

    // Idempotency: already failed/cancelled and a recovery credit exists → no-op
    if (txn.status === PayoutTransaction.STATUS.FAILED || txn.status === PayoutTransaction.STATUS.CANCELLED) {
      // Check if recovery credit already created
      const existingRecovery = payoutTransactionRepo.findByReferenceAndType(
        transactionId,
        PayoutTransaction.TYPE.RECOVERY_CREDIT
      );
      if (existingRecovery) {
        return {
          originalTransaction: txn,
          recoveryTransaction: existingRecovery,
          alreadyRecovered: true,
          message: 'Transaction was already failed and recovery credit was already issued',
        };
      }
    }

    // Validate: only initiated or completed transactions can be marked failed
    if (![PayoutTransaction.STATUS.INITIATED, PayoutTransaction.STATUS.COMPLETED].includes(txn.status)) {
      throw new Error(
        `Cannot mark transaction as failed: current status is "${txn.status}". ` +
        `Only "initiated" or "completed" transactions can be marked as failed.`
      );
    }

    // Transition the original transaction to failed
    const updatedTxn = payoutTransactionRepo.update(transactionId, {
      status: PayoutTransaction.STATUS.FAILED,
      description: `${txn.description || ''} [FAILED: ${reason}]`.trim(),
    });

    // Calculate recovery amount — the absolute value of whatever was debited/credited
    // For advances (positive): recover that positive amount back
    // For withdrawals (negative): the negative amount was already taken, credit it back as positive
    const recoveryAmount = Math.abs(txn.amount);

    // Create recovery credit transaction
    const recoveryTxn = payoutTransactionRepo.create({
      userId: txn.userId,
      type: PayoutTransaction.TYPE.RECOVERY_CREDIT,
      referenceId: transactionId,
      referenceType: 'payout_transaction',
      amount: recoveryAmount, // Always positive — crediting money back
      status: PayoutTransaction.STATUS.COMPLETED,
      description: `Recovery credit for failed transaction ${transactionId} (${reason})`,
    });

    // If this was an advance payout transaction, update the AdvancePayout record too
    if (txn.type === PayoutTransaction.TYPE.ADVANCE && txn.referenceId) {
      const advance = advancePayoutRepo.findBySaleId(txn.referenceId);
      if (advance && advance.status !== AdvancePayout.STATUS.RECOVERED) {
        advancePayoutRepo.update(advance.id, {
          status: AdvancePayout.STATUS.FAILED,
        });
      }
    }

    return {
      originalTransaction: updatedTxn,
      recoveryTransaction: recoveryTxn,
      alreadyRecovered: false,
    };
  }
}

module.exports = new RecoveryService();
