const db = require('../db/Database');
const Sale = require('../models/Sale');

/**
 * Data access layer for Sale entities.
 */
class SaleRepository {
  /**
   * Create a new sale.
   * @param {object} data
   * @returns {object} Created sale row
   */
  create(data) {
    const sale = new Sale(data);
    sale.validate();
    return db.insert('sales', sale.toJSON());
  }

  /**
   * Find a sale by ID.
   * @param {string} id
   * @returns {object|null}
   */
  findById(id) {
    return db.findById('sales', id);
  }

  /**
   * Find all pending sales (eligible for advance payout).
   * @returns {Array<object>}
   */
  findPending() {
    return db.findWhere('sales', row => row.status === Sale.STATUS.PENDING);
  }

  /**
   * Find all sales belonging to a user.
   * @param {string} userId
   * @returns {Array<object>}
   */
  findByUserId(userId) {
    return db.findWhere('sales', row => row.userId === userId);
  }

  /**
   * Update a sale's fields.
   * @param {string} id
   * @param {object} updates
   * @returns {object|null}
   */
  update(id, updates) {
    return db.update('sales', id, updates);
  }
}

module.exports = new SaleRepository();
