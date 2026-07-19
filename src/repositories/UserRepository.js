const db = require('../db/Database');
const User = require('../models/User');

/**
 * Data access layer for User entities.
 */
class UserRepository {
  /**
   * Create a new user.
   * @param {object} data - User data
   * @returns {object} Created user row
   */
  create(data) {
    const user = new User(data);
    user.validate();
    return db.insert('users', user.toJSON());
  }

  /**
   * Find a user by ID.
   * @param {string} id
   * @returns {object|null}
   */
  findById(id) {
    return db.findById('users', id);
  }

  /**
   * Find all users.
   * @returns {Array<object>}
   */
  findAll() {
    return db.findWhere('users', () => true);
  }
}

module.exports = new UserRepository();
