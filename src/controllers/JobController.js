const advancePayoutService = require('../services/AdvancePayoutService');

/**
 * JobController — handles cron job simulation endpoints.
 */
class JobController {
  /**
   * POST /jobs/advance-payout
   * Trigger the advance payout job for all eligible pending sales.
   */
  runAdvancePayoutJob(req, res) {
    try {
      const result = advancePayoutService.processAdvancePayouts();
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
}

module.exports = new JobController();
