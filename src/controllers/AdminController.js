const reconciliationService = require('../services/ReconciliationService');

/**
 * AdminController — handles admin reconciliation requests.
 */
class AdminController {
  /**
   * POST /admin/sales/:id/reconcile
   * Reconcile a sale to 'approved' or 'rejected'.
   */
  reconcileSale(req, res) {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!status) {
        return res.status(400).json({
          error: 'Missing required field: status (must be "approved" or "rejected")',
        });
      }

      const result = reconciliationService.reconcile(id, status);

      if (result.alreadyReconciled) {
        return res.status(200).json({
          message: result.message,
          sale: result.sale,
        });
      }

      return res.status(200).json({
        sale: result.sale,
        finalPayout: result.finalPayout,
      });
    } catch (err) {
      if (err.message.includes('not found')) {
        return res.status(404).json({ error: err.message });
      }
      return res.status(400).json({ error: err.message });
    }
  }
}

module.exports = new AdminController();
