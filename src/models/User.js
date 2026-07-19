const { v4: uuidv4 } = require('uuid');

/**
 * User entity.
 * Represents a seller/affiliate who earns from sales and receives payouts.
 */
class User {
  /**
   * @param {object} params
   * @param {string} [params.id]
   * @param {string} params.name
   * @param {string} [params.email]
   */
  constructor({ id, name, email }) {
    this.id = id || uuidv4();
    this.name = name;
    this.email = email || null;
    this.createdAt = new Date().toISOString();
  }

  /**
   * Validate required fields.
   * @throws {Error} If name is missing
   */
  validate() {
    if (!this.name || typeof this.name !== 'string') {
      throw new Error('User name is required and must be a string');
    }
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      email: this.email,
      createdAt: this.createdAt,
    };
  }
}

module.exports = User;
