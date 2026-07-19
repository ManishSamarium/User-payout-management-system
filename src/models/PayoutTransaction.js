const { v4: uuidv4 } = require('uuid');

/**
 * Transaction types in the payout ledger.
 */
const TRANSACTION_TYPE = {
  ADVANCE: 'advance',                // 10% advance on pending sale (positive)
  FINAL_PAYOUT: 'final_payout',      // Remaining payout on approved sale (positive)
  ADJUSTMENT: 'adjustment',          // Negative adjustment for rejected sale's advance
  RECOVERY_CREDIT: 'recovery_credit', // Credit back from failed payout (positive)
  WITHDRAWAL: 'withdrawal',          // User withdrawal (negative)
};

/**
 * Transaction statuses.
 * 
 * State machine:
 *   initiated → completed
 *   initiated → failed
 *   initiated → cancelled
 */
const TRANSACTION_STATUS = {
  INITIATED: 'initiated',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
};

/**
 * PayoutTransaction entity.
 * Immutable ledger entry recording every money movement.
 * Balance is derived as SUM(amount) WHERE status = 'completed'.
 * 
 * Amounts are signed:
 *   Positive = money flowing INTO user's balance
 *   Negative = money flowing OUT (withdrawals)
 */
class PayoutTransaction {
  /**
   * @param {object} params
   * @param {string} [params.id]
   * @param {string} params.userId
   * @param {string} params.type - One of TRANSACTION_TYPE values
   * @param {string} [params.referenceId] - saleId or advancePayoutId
   * @param {string} [params.referenceType] - 'sale' or 'advance_payout'
   * @param {number} params.amount - Signed amount
   * @param {string} [params.status]
   * @param {string} [params.description]
   */
  constructor({ id, userId, type, referenceId, referenceType, amount, status, description, createdAt, updatedAt }) {
    this.id = id || uuidv4();
    this.userId = userId;
    this.type = type;
    this.referenceId = referenceId || null;
    this.referenceType = referenceType || null;
    this.amount = amount;
    this.status = status || TRANSACTION_STATUS.INITIATED;
    this.description = description || null;
    this.createdAt = createdAt || new Date().toISOString();
    this.updatedAt = updatedAt || this.createdAt;
  }

  validate() {
    if (!this.userId) throw new Error('PayoutTransaction userId is required');
    if (!Object.values(TRANSACTION_TYPE).includes(this.type)) {
      throw new Error(`Invalid transaction type: ${this.type}`);
    }
    if (typeof this.amount !== 'number') {
      throw new Error('PayoutTransaction amount must be a number');
    }
    if (!Object.values(TRANSACTION_STATUS).includes(this.status)) {
      throw new Error(`Invalid transaction status: ${this.status}`);
    }
  }

  toJSON() {
    return {
      id: this.id,
      userId: this.userId,
      type: this.type,
      referenceId: this.referenceId,
      referenceType: this.referenceType,
      amount: this.amount,
      status: this.status,
      description: this.description,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}

PayoutTransaction.TYPE = TRANSACTION_TYPE;
PayoutTransaction.STATUS = TRANSACTION_STATUS;
module.exports = PayoutTransaction;
