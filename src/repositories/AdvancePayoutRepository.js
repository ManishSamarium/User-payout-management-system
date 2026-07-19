const db = require('../db/Database');
const AdvancePayout = require('../models/AdvancePayout');

/**
 * Data access layer for AdvancePayout entities.
 * The underlying table has a UNIQUE constraint on saleId,
 * so inserting a duplicate will throw — this is intentional.
 */
class AdvancePayoutRepository {
  /**
   * Create an advance payout. Will throw on duplicate saleId (UNIQUE constraint).
   * @param {object} data
   * @returns {object} Created advance payout row
   * @throws {Error} If an advance for this saleId already exists
   */
  create(data) {
    const advance = new AdvancePayout(data);
    advance.validate();
    return db.insert('advance_payouts', advance.toJSON());
  }

  /**
   * Find an advance payout by ID.
   * @param {string} id
   * @returns {object|null}
   */
  findById(id) {
    return db.findById('advance_payouts', id);
  }

  /**
   * Find the advance payout for a specific sale.
   * @param {string} saleId
   * @returns {object|null}
   */
  findBySaleId(saleId) {
    return db.findOneBy('advance_payouts', 'saleId', saleId);
  }

  /**
   * Find all advance payouts for a user.
   * @param {string} userId
   * @returns {Array<object>}
   */
  findByUserId(userId) {
    return db.findWhere('advance_payouts', row => row.userId === userId);
  }

  /**
   * Update an advance payout's fields.
   * @param {string} id
   * @param {object} updates
   * @returns {object|null}
   */
  update(id, updates) {
    return db.update('advance_payouts', id, { ...updates, updatedAt: new Date().toISOString() });
  }
}

module.exports = new AdvancePayoutRepository();
