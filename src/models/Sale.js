const { v4: uuidv4 } = require('uuid');

/**
 * Valid sale statuses and their allowed transitions.
 * Once reconciled, a sale's status is immutable.
 */
const SALE_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
};

const VALID_TRANSITIONS = {
  [SALE_STATUS.PENDING]: [SALE_STATUS.APPROVED, SALE_STATUS.REJECTED],
  [SALE_STATUS.APPROVED]: [],   // terminal
  [SALE_STATUS.REJECTED]: [],   // terminal
};

/**
 * Sale entity.
 * Represents a single sale that generates earnings for a user.
 */
class Sale {
  /**
   * @param {object} params
   * @param {string} [params.id]
   * @param {string} params.userId
   * @param {string} params.brand
   * @param {number} params.earnings
   * @param {string} [params.status]
   * @param {string|null} [params.reconciledAt]
   * @param {string} [params.createdAt]
   */
  constructor({ id, userId, brand, earnings, status, reconciledAt, createdAt }) {
    this.id = id || uuidv4();
    this.userId = userId;
    this.brand = brand;
    this.earnings = earnings;
    this.status = status || SALE_STATUS.PENDING;
    this.reconciledAt = reconciledAt || null;
    this.createdAt = createdAt || new Date().toISOString();
  }

  /**
   * Check if this sale can transition to the given status.
   * @param {string} newStatus
   * @returns {boolean}
   */
  canTransitionTo(newStatus) {
    const allowed = VALID_TRANSITIONS[this.status] || [];
    return allowed.includes(newStatus);
  }

  /**
   * Check if this sale has already been reconciled.
   * @returns {boolean}
   */
  isReconciled() {
    return this.reconciledAt !== null;
  }

  validate() {
    if (!this.userId) throw new Error('Sale userId is required');
    if (!this.brand || typeof this.brand !== 'string') throw new Error('Sale brand is required');
    if (typeof this.earnings !== 'number' || this.earnings < 0) {
      throw new Error('Sale earnings must be a non-negative number');
    }
    if (!Object.values(SALE_STATUS).includes(this.status)) {
      throw new Error(`Invalid sale status: ${this.status}`);
    }
  }

  toJSON() {
    return {
      id: this.id,
      userId: this.userId,
      brand: this.brand,
      earnings: this.earnings,
      status: this.status,
      reconciledAt: this.reconciledAt,
      createdAt: this.createdAt,
    };
  }
}

Sale.STATUS = SALE_STATUS;
module.exports = Sale;
