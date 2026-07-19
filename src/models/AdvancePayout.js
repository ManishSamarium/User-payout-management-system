const { v4: uuidv4 } = require('uuid');

/**
 * Valid advance payout statuses and allowed transitions.
 * 
 * State machine:
 *   initiated → transferred  (success)
 *   initiated → failed       (bank failure)
 *   initiated → cancelled    (admin cancel)
 *   failed    → recovered    (amount credited back)
 *   cancelled → recovered    (amount credited back)
 */
const ADVANCE_STATUS = {
  INITIATED: 'initiated',
  TRANSFERRED: 'transferred',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  RECOVERED: 'recovered',
};

const VALID_TRANSITIONS = {
  [ADVANCE_STATUS.INITIATED]: [ADVANCE_STATUS.TRANSFERRED, ADVANCE_STATUS.FAILED, ADVANCE_STATUS.CANCELLED],
  [ADVANCE_STATUS.TRANSFERRED]: [],
  [ADVANCE_STATUS.FAILED]: [ADVANCE_STATUS.RECOVERED],
  [ADVANCE_STATUS.CANCELLED]: [ADVANCE_STATUS.RECOVERED],
  [ADVANCE_STATUS.RECOVERED]: [],
};

/**
 * AdvancePayout entity.
 * Represents the one-time 10% advance payout on a pending sale.
 * UNIQUE constraint on saleId guarantees at most one advance per sale.
 */
class AdvancePayout {
  /**
   * @param {object} params
   * @param {string} [params.id]
   * @param {string} params.saleId - Foreign key to Sale (UNIQUE constrained)
   * @param {string} params.userId - Foreign key to User
   * @param {number} params.amount - 10% of the sale's earnings
   * @param {string} [params.status]
   */
  constructor({ id, saleId, userId, amount, status, createdAt, updatedAt }) {
    this.id = id || uuidv4();
    this.saleId = saleId;
    this.userId = userId;
    this.amount = amount;
    this.status = status || ADVANCE_STATUS.INITIATED;
    this.createdAt = createdAt || new Date().toISOString();
    this.updatedAt = updatedAt || this.createdAt;
  }

  canTransitionTo(newStatus) {
    const allowed = VALID_TRANSITIONS[this.status] || [];
    return allowed.includes(newStatus);
  }

  validate() {
    if (!this.saleId) throw new Error('AdvancePayout saleId is required');
    if (!this.userId) throw new Error('AdvancePayout userId is required');
    if (typeof this.amount !== 'number' || this.amount < 0) {
      throw new Error('AdvancePayout amount must be a non-negative number');
    }
  }

  toJSON() {
    return {
      id: this.id,
      saleId: this.saleId,
      userId: this.userId,
      amount: this.amount,
      status: this.status,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}

AdvancePayout.STATUS = ADVANCE_STATUS;
module.exports = AdvancePayout;
