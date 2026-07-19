/**
 * Test setup — resets the in-memory database before each test
 * to ensure test isolation.
 */
const db = require('../src/db/Database');

function resetDatabase() {
  db.reset();
}

module.exports = { resetDatabase };
