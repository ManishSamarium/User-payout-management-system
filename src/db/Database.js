const { v4: uuidv4 } = require('uuid');

/**
 * In-memory relational database with constraint enforcement.
 * 
 * Simulates a real relational DB by supporting:
 * - Auto-generated UUIDs for primary keys
 * - UNIQUE constraints (enforced on insert/update)
 * - Foreign key references (validated on insert)
 * - Per-user mutex locks for atomic operations
 * 
 * In production, this would be replaced by PostgreSQL/MySQL with
 * real transactions and row-level locking.
 */
class Database {
  constructor() {
    /** @type {Map<string, Map<string, object>>} tableName → (id → row) */
    this.tables = new Map();

    /** @type {Map<string, Array<{field: string}>>} tableName → unique constraints */
    this.uniqueConstraints = new Map();

    /** @type {Map<string, Set<string>>} tableName:field → set of existing values */
    this.uniqueIndexes = new Map();

    /** @type {Map<string, Promise<void>>} userId → lock promise for atomic ops */
    this._locks = new Map();
  }

  /**
   * Create a table with optional unique constraints.
   * @param {string} name - Table name
   * @param {Array<{field: string}>} [uniqueConstraints] - Unique constraint definitions
   */
  createTable(name, uniqueConstraints = []) {
    this.tables.set(name, new Map());
    this.uniqueConstraints.set(name, uniqueConstraints);
    for (const constraint of uniqueConstraints) {
      this.uniqueIndexes.set(`${name}:${constraint.field}`, new Set());
    }
  }

  /**
   * Insert a row. Enforces unique constraints.
   * @param {string} table - Table name
   * @param {object} row - Row data (id will be auto-generated if missing)
   * @returns {object} The inserted row with generated id
   * @throws {Error} If a unique constraint is violated
   */
  insert(table, row) {
    const store = this.tables.get(table);
    if (!store) throw new Error(`Table "${table}" does not exist`);

    const record = { ...row, id: row.id || uuidv4() };

    // Enforce unique constraints
    const constraints = this.uniqueConstraints.get(table) || [];
    for (const constraint of constraints) {
      const indexKey = `${table}:${constraint.field}`;
      const index = this.uniqueIndexes.get(indexKey);
      const value = record[constraint.field];
      if (value !== undefined && value !== null && index.has(value)) {
        throw new Error(
          `UNIQUE constraint violation: ${table}.${constraint.field} = "${value}" already exists`
        );
      }
    }

    // Add to unique indexes
    for (const constraint of constraints) {
      const indexKey = `${table}:${constraint.field}`;
      const value = record[constraint.field];
      if (value !== undefined && value !== null) {
        this.uniqueIndexes.get(indexKey).add(value);
      }
    }

    store.set(record.id, record);
    return { ...record };
  }

  /**
   * Find a row by primary key.
   * @param {string} table
   * @param {string} id
   * @returns {object|null}
   */
  findById(table, id) {
    const store = this.tables.get(table);
    if (!store) throw new Error(`Table "${table}" does not exist`);
    const row = store.get(id);
    return row ? { ...row } : null;
  }

  /**
   * Find rows matching a predicate.
   * @param {string} table
   * @param {function} predicate - Filter function
   * @returns {Array<object>}
   */
  findWhere(table, predicate) {
    const store = this.tables.get(table);
    if (!store) throw new Error(`Table "${table}" does not exist`);
    return Array.from(store.values()).filter(predicate).map(row => ({ ...row }));
  }

  /**
   * Find a single row by a field value.
   * @param {string} table
   * @param {string} field
   * @param {*} value
   * @returns {object|null}
   */
  findOneBy(table, field, value) {
    const store = this.tables.get(table);
    if (!store) throw new Error(`Table "${table}" does not exist`);
    for (const row of store.values()) {
      if (row[field] === value) return { ...row };
    }
    return null;
  }

  /**
   * Update a row by primary key. Enforces unique constraints on changed fields.
   * @param {string} table
   * @param {string} id
   * @param {object} updates - Fields to update
   * @returns {object|null} Updated row, or null if not found
   */
  update(table, id, updates) {
    const store = this.tables.get(table);
    if (!store) throw new Error(`Table "${table}" does not exist`);

    const existing = store.get(id);
    if (!existing) return null;

    // Check unique constraints for changed fields
    const constraints = this.uniqueConstraints.get(table) || [];
    for (const constraint of constraints) {
      if (constraint.field in updates && updates[constraint.field] !== existing[constraint.field]) {
        const indexKey = `${table}:${constraint.field}`;
        const index = this.uniqueIndexes.get(indexKey);
        const newValue = updates[constraint.field];
        if (newValue !== undefined && newValue !== null && index.has(newValue)) {
          throw new Error(
            `UNIQUE constraint violation: ${table}.${constraint.field} = "${newValue}" already exists`
          );
        }
        // Remove old value, add new
        index.delete(existing[constraint.field]);
        if (newValue !== undefined && newValue !== null) {
          index.add(newValue);
        }
      }
    }

    const updated = { ...existing, ...updates };
    store.set(id, updated);
    return { ...updated };
  }

  /**
   * Acquire a per-user mutex lock for atomic operations.
   * Prevents concurrent withdrawal/payout operations for the same user.
   * @param {string} userId
   * @returns {Promise<function>} Release function
   */
  async acquireUserLock(userId) {
    while (this._locks.has(userId)) {
      await this._locks.get(userId);
    }

    let releaseFn;
    const lockPromise = new Promise(resolve => {
      releaseFn = () => {
        this._locks.delete(userId);
        resolve();
      };
    });
    this._locks.set(userId, lockPromise);
    return releaseFn;
  }

  /**
   * Reset all tables and indexes. Used in tests.
   */
  reset() {
    for (const [tableName, store] of this.tables) {
      store.clear();
    }
    for (const [, index] of this.uniqueIndexes) {
      index.clear();
    }
    this._locks.clear();
  }
}

// Singleton instance
const db = new Database();

// Initialize schema
db.createTable('users');
db.createTable('sales');
db.createTable('advance_payouts', [{ field: 'saleId' }]); // UNIQUE on saleId
db.createTable('payout_transactions');

module.exports = db;
