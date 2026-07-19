const saleRepo = require('../repositories/SaleRepository');
const userRepo = require('../repositories/UserRepository');

/**
 * SaleController — handles sale creation requests.
 */
class SaleController {
  /**
   * POST /sales
   * Create a new sale with status 'pending'.
   */
  createSale(req, res) {
    try {
      const { userId, brand, earnings } = req.body;

      if (!userId || !brand || earnings === undefined) {
        return res.status(400).json({
          error: 'Missing required fields: userId, brand, earnings',
        });
      }

      // Validate user exists
      const user = userRepo.findById(userId);
      if (!user) {
        return res.status(404).json({ error: `User ${userId} not found` });
      }

      const sale = saleRepo.create({ userId, brand, earnings });
      return res.status(201).json(sale);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }
}

module.exports = new SaleController();
