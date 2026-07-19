const db = require('../db/Database');
const PayoutTransaction = require('../models/PayoutTransaction');

/**
 * Data access layer for PayoutTransaction entities (the ledger).
 */
class PayoutTransactionRepository {
  /**
   * Create a new transaction entry.
   * @param {object} data
   * @returns {object} Created transaction row
   */
  create(data) {
    const txn = new PayoutTransaction(data);
    txn.validate();
    return db.insert('payout_transactions', txn.toJSON());
  }

  /**
   * Find a transaction by ID.
   * @param {string} id
   * @returns {object|null}
   */
  findById(id) {
    return db.findById('payout_transactions', id);
  }

  /**
   * Find all transactions for a user.
   * @param {string} userId
   * @returns {Array<object>}
   */
  findByUserId(userId) {
    return db.findWhere('payout_transactions', row => row.userId === userId);
  }

  /**
   * Find all completed transactions for a user (used for balance calculation).
   * @param {string} userId
   * @returns {Array<object>}
   */
  findCompletedByUserId(userId) {
    return db.findWhere('payout_transactions', row =>
      row.userId === userId && row.status === PayoutTransaction.STATUS.COMPLETED
    );
  }

  /**
   * Find a transaction by reference (e.g., saleId + type) to check for idempotency.
   * @param {string} referenceId
   * @param {string} type
   * @returns {object|null}
   */
  findByReferenceAndType(referenceId, type) {
    return db.findOneBy('payout_transactions', 'referenceId', referenceId) 
      ? db.findWhere('payout_transactions', row => 
          row.referenceId === referenceId && row.type === type
        )[0] || null
      : null;
  }

  /**
   * Find the last completed withdrawal for a user.
   * @param {string} userId
   * @returns {object|null}
   */
  findLastWithdrawal(userId) {
    const withdrawals = db.findWhere('payout_transactions', row =>
      row.userId === userId &&
      row.type === PayoutTransaction.TYPE.WITHDRAWAL &&
      row.status === PayoutTransaction.STATUS.COMPLETED
    );
    if (withdrawals.length === 0) return null;
    // Sort by createdAt descending, return the most recent
    withdrawals.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return withdrawals[0];
  }

  /**
   * Update a transaction's fields.
   * @param {string} id
   * @param {object} updates
   * @returns {object|null}
   */
  update(id, updates) {
    return db.update('payout_transactions', id, { ...updates, updatedAt: new Date().toISOString() });
  }
}

module.exports = new PayoutTransactionRepository();
