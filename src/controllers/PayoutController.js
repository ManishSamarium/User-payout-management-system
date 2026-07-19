const recoveryService = require('../services/RecoveryService');

/**
 * PayoutController — handles payout-related operations (failure simulation, recovery).
 */
class PayoutController {
  /**
   * POST /payouts/:transactionId/mark-failed
   * Simulate a failed/cancelled payout and trigger recovery.
   */
  markFailed(req, res) {
    try {
      const { transactionId } = req.params;
      const { reason } = req.body;

      const result = recoveryService.markTransactionFailed(transactionId, reason || 'bank_transfer_failed');

      if (result.alreadyRecovered) {
        return res.status(200).json({
          message: result.message,
          originalTransaction: result.originalTransaction,
          recoveryTransaction: result.recoveryTransaction,
        });
      }

      return res.status(200).json({
        originalTransaction: result.originalTransaction,
        recoveryTransaction: result.recoveryTransaction,
      });
    } catch (err) {
      if (err.message.includes('not found')) {
        return res.status(404).json({ error: err.message });
      }
      return res.status(400).json({ error: err.message });
    }
  }
}

module.exports = new PayoutController();
