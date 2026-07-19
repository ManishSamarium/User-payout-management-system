# User Payout Management System

A production-grade payout management system built in Node.js that handles advance payouts, reconciliation, withdrawals, and failed payout recovery with full ledger-based accounting, idempotency guarantees, and concurrency safety.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Design Trade-offs](#design-trade-offs)
- [Entity-Relationship Diagram](#entity-relationship-diagram)
- [Class Design](#class-design)
- [API Documentation](#api-documentation)
- [Edge Cases Handled](#edge-cases-handled)
- [Assumptions](#assumptions)
- [How to Run](#how-to-run)
- [How to Test](#how-to-test)
- [Worked Example](#worked-example)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                       HTTP Layer                            │
│  routes/index.js  →  Express router definitions             │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│                    Controller Layer                          │
│  SaleController │ AdminController │ JobController            │
│  UserController │ PayoutController                           │
│  — Request validation, response formatting, error mapping   │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│                     Service Layer                            │
│  AdvancePayoutService │ ReconciliationService                │
│  WithdrawalService    │ RecoveryService                      │
│  BalanceService                                              │
│  — Business rules, state machines, idempotency logic         │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│                   Repository Layer                           │
│  UserRepo │ SaleRepo │ AdvancePayoutRepo │ PayoutTxnRepo     │
│  — Data access, query methods, abstraction over DB           │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│                   Database Layer                             │
│  In-memory relational store with:                            │
│  • UNIQUE constraints  • Per-user mutex locks                │
│  • Foreign key semantics                                     │
└─────────────────────────────────────────────────────────────┘
```

**Why this architecture?**
- **Separation of concerns**: Each layer has a single responsibility. Controllers never touch the DB directly; services never format HTTP responses.
- **Testability**: Services are unit-testable without HTTP. Repositories can be swapped for a real DB without changing business logic.
- **Production-readiness**: The in-memory DB enforces the same constraints (UNIQUE, locks) that a real PostgreSQL/MySQL would, so the code doesn't need to change when upgrading.

---

## Design Trade-offs

### 1. Ledger-Based Balance vs. Mutable Balance Field

| Aspect | Ledger-Based (chosen) | Mutable Field |
|--------|----------------------|---------------|
| **Auditability** | ✅ Every ₹ has a traceable transaction | ❌ Balance can drift silently |
| **Consistency** | ✅ Balance = SUM(transactions) by definition | ⚠️ Must keep field in sync |
| **Performance** | ⚠️ Requires SUM on read | ✅ O(1) read |
| **Recovery** | ✅ Replay from ledger | ❌ Hard to reconstruct |

**Decision**: Ledger-based. For a financial system handling real money, auditability and correctness trump read performance. In production, we'd add a materialized view or Redis cache for balance reads.

### 2. UNIQUE Constraint vs. Application-Level Check

**Decision**: UNIQUE constraint on `AdvancePayout.saleId`. A "check-then-insert" pattern has a TOCTOU race condition — two concurrent job instances could both see "no advance exists" and both insert. The DB constraint makes this physically impossible.

### 3. Recovery Credit & 24h Withdrawal Cooldown

**Decision**: Recovery credits do NOT reset the 24h timer. The cooldown is a fraud-prevention mechanism tied to user-initiated withdrawals. A system-generated recovery credit is a correction, not a withdrawal. Resetting the timer on recovery would penalize users whose payouts failed.

### 4. SQL vs. NoSQL

**Decision**: Relational (SQL-like). The data model has strong relationships (User → Sales → AdvancePayouts → Transactions). Referential integrity, UNIQUE constraints, and JOIN-like queries are natural in SQL. NoSQL would require denormalization and application-level constraint enforcement.

### 5. Synchronous vs. Asynchronous Job Processing

**Decision**: Synchronous (endpoint-triggered). The advance payout job is triggered via `POST /jobs/advance-payout`, processing all eligible sales in one pass. In production, this would be a queue-based async worker for scalability, but the synchronous approach is simpler, testable, and sufficient for the assignment scope.

---

## Entity-Relationship Diagram

```
┌──────────────┐       ┌──────────────────────┐
│    USER      │       │        SALE           │
├──────────────┤       ├──────────────────────┤
│ id (PK)      │──┐    │ id (PK)              │
│ name         │  │    │ userId (FK → User)    │
│ email        │  └───>│ brand                 │
│ createdAt    │       │ earnings              │
└──────────────┘       │ status (pending/      │
                       │   approved/rejected)  │
                       │ reconciledAt          │
                       │ createdAt             │
                       └───────┬───────────────┘
                               │ 0..1
                       ┌───────▼───────────────┐
                       │   ADVANCE_PAYOUT      │
                       ├───────────────────────┤
                       │ id (PK)               │
                       │ saleId (FK, UNIQUE)    │◄── one advance per sale
                       │ userId (FK → User)     │
                       │ amount                 │
                       │ status (initiated/     │
                       │   transferred/failed/  │
                       │   cancelled/recovered) │
                       │ createdAt, updatedAt   │
                       └───────────────────────┘

┌──────────────────────────────────────┐
│       PAYOUT_TRANSACTION (Ledger)    │
├──────────────────────────────────────┤
│ id (PK)                             │
│ userId (FK → User)                  │
│ type (advance/final_payout/         │
│       adjustment/recovery_credit/   │
│       withdrawal)                    │
│ referenceId (saleId or txnId)       │
│ referenceType                        │
│ amount (signed: +credit, -debit)    │
│ status (initiated/completed/        │
│         failed/cancelled)            │
│ description                          │
│ createdAt, updatedAt                │
└──────────────────────────────────────┘

Balance = SUM(amount) WHERE status = 'completed'
```

---

## Class Design

### Models
- **User** — id, name, email, validation
- **Sale** — id, userId, brand, earnings, status enum, state transition rules, reconciledAt
- **AdvancePayout** — id, saleId (UNIQUE), userId, amount, status enum with state machine
- **PayoutTransaction** — id, userId, type enum, signed amount, status, reference tracking

### Services
| Service | Responsibility |
|---------|---------------|
| `AdvancePayoutService` | Processes 10% advance for eligible pending sales. Idempotent via UNIQUE constraint. |
| `ReconciliationService` | Approves/rejects sales. Calculates final payout or negative adjustment. Idempotent via `reconciledAt`. |
| `WithdrawalService` | Enforces 24h cooldown, balance check, per-user mutex for concurrency safety. |
| `RecoveryService` | Marks failed payouts, creates recovery credits. Idempotent state transitions. |
| `BalanceService` | Derives balance from ledger SUM. Provides breakdown by transaction type. |

### Repositories
Thin data-access layer abstracting the in-memory DB. Each repository handles CRUD for its entity with proper constraint enforcement.

---

## API Documentation

All endpoints are prefixed with `/api`.

### 1. Create User
```
POST /api/users
```
**Request:**
```json
{ "name": "John Doe", "email": "john@example.com" }
```
**Response (201):**
```json
{ "id": "user1", "name": "John Doe", "email": "john@example.com", "createdAt": "2025-01-01T00:00:00.000Z" }
```

---

### 2. Create Sale
```
POST /api/sales
```
**Request:**
```json
{ "userId": "user1", "brand": "BrandA", "earnings": 40 }
```
**Response (201):**
```json
{ "id": "sale_uuid", "userId": "user1", "brand": "BrandA", "earnings": 40, "status": "pending", "reconciledAt": null, "createdAt": "..." }
```

---

### 3. Trigger Advance Payout Job
```
POST /api/jobs/advance-payout
```
**Request:** (no body)

**Response (200):**
```json
{
  "processed": 3,
  "skipped": 0,
  "failed": 0,
  "details": [
    { "saleId": "sale1", "advancePayoutId": "ap_uuid", "advanceAmount": 4, "status": "transferred" }
  ]
}
```
**Second run (idempotent):**
```json
{ "processed": 0, "skipped": 3, "failed": 0, "details": [{ "saleId": "sale1", "reason": "already_has_advance", "status": "skipped" }] }
```

---

### 4. Reconcile Sale
```
POST /api/admin/sales/:id/reconcile
```
**Request:**
```json
{ "status": "approved" }
```
**Response (200) — Approved:**
```json
{
  "sale": { "id": "sale1", "status": "approved", "reconciledAt": "..." },
  "finalPayout": { "type": "final_payout", "amount": 36, "advanceDeducted": 4, "transactionId": "txn_uuid" }
}
```
**Response (200) — Rejected:**
```json
{
  "sale": { "id": "sale1", "status": "rejected", "reconciledAt": "..." },
  "finalPayout": { "type": "adjustment", "amount": -4, "transactionId": "txn_uuid" }
}
```
**Response (200) — Already Reconciled (idempotent):**
```json
{ "message": "Sale sale1 was already reconciled to \"approved\" at ...", "sale": { ... } }
```

---

### 5. Withdraw
```
POST /api/users/:id/withdraw
```
**Request:**
```json
{ "amount": 68 }
```
**Response (200):**
```json
{ "transactionId": "txn_uuid", "amount": 68, "status": "completed", "withdrawableBalance": 0 }
```
**Response (429) — Cooldown active:**
```json
{ "error": "Withdrawal restricted: 24-hour cooldown has not elapsed", "nextAllowedAt": "2025-01-02T10:00:00.000Z" }
```
**Response (400) — Insufficient balance:**
```json
{ "error": "Insufficient balance. Available: ₹12", "availableBalance": 12 }
```

---

### 6. Mark Payout Failed (trigger recovery)
```
POST /api/payouts/:transactionId/mark-failed
```
**Request:**
```json
{ "reason": "bank_transfer_failed" }
```
**Response (200):**
```json
{
  "originalTransaction": { "id": "txn1", "status": "failed", ... },
  "recoveryTransaction": { "id": "txn_new", "type": "recovery_credit", "amount": 4, "status": "completed", ... }
}
```

---

### 7. Get Balance
```
GET /api/users/:id/balance
```
**Response (200):**
```json
{
  "userId": "user1",
  "withdrawableBalance": 68,
  "breakdown": {
    "advancePayouts": 12,
    "finalPayouts": 72,
    "adjustments": -4,
    "recoveryCredits": 0,
    "withdrawals": -12
  },
  "lastWithdrawalAt": "2025-01-01T10:00:00.000Z"
}
```

---

### 8. Get Transactions (Ledger)
```
GET /api/users/:id/transactions
```
**Response (200):**
```json
{
  "userId": "user1",
  "transactions": [
    { "id": "txn1", "type": "advance", "amount": 4, "status": "completed", "referenceId": "sale1", "createdAt": "..." },
    { "id": "txn2", "type": "adjustment", "amount": -4, "status": "completed", "referenceId": "sale1", "createdAt": "..." },
    { "id": "txn3", "type": "final_payout", "amount": 36, "status": "completed", "referenceId": "sale2", "createdAt": "..." }
  ]
}
```

---

## Edge Cases Handled

| # | Edge Case | How It's Handled |
|---|-----------|-----------------|
| 1 | **Advance payout job runs twice on same pending sale** | UNIQUE constraint on `AdvancePayout.saleId` rejects the duplicate INSERT. Job reports it as "skipped". No duplicate money. |
| 2 | **Reconciliation on a sale that never got an advance** | Advance amount defaults to ₹0. Approved → full earnings as final payout. Rejected → no adjustment (nothing to claw back). |
| 3 | **Reconciliation runs twice on same sale** | `reconciledAt` guard: second call returns "already reconciled" with no side effects. Balance unchanged. |
| 4 | **Sale earnings = ₹0** | Advance job skips zero-earnings sales (10% of 0 = 0, not worth a record). Reconciliation handles gracefully with ₹0 final payout. |
| 5 | **User has zero pending sales when advance job runs** | Job returns `{ processed: 0, skipped: 0 }`. No errors, no transactions created. |
| 6 | **Withdrawal attempted before 24h has elapsed** | Server checks timestamp of last completed withdrawal. Returns HTTP 429 with `nextAllowedAt` timestamp. |
| 7 | **Payout transaction fails after being marked initiated** | State machine transitions to `failed`. Recovery service creates a `recovery_credit` transaction for the same amount. Idempotent — recovering an already-recovered txn is a no-op. |
| 8 | **Negative final payout (rejected advances > approved earnings)** | Balance can go negative. User cannot withdraw until future approved payouts bring balance positive. Negative balance is carried forward, never "forgiven". |
| 9 | **Concurrent withdrawal requests (double-submit)** | Per-user mutex lock ensures only one withdrawal processes at a time. Second request fails (either insufficient balance or 24h cooldown). |

---

## Assumptions

1. **Recovery credit ≠ withdrawal for 24h timer**: A system-initiated recovery credit does NOT reset the 24h withdrawal cooldown. Only user-initiated completed withdrawals advance the timer.

2. **Advance payout is immediate**: For simplicity, advance payouts are marked `transferred` immediately upon creation. In production, this would go through a payment gateway with async confirmation.

3. **Per-sale advance calculation**: The 10% advance is calculated per individual sale's earnings (not as a batch total), matching the worked example.

4. **Zero-earnings sales are ineligible for advance**: Creating a ₹0 advance payout record has no financial value, so we skip these.

5. **Negative balance is allowed**: When rejected sale adjustments exceed the user's balance, the balance goes negative. This represents a debt the user owes, recoverable from future approved payouts.

6. **Reconciliation is final**: Once a sale is approved or rejected, it cannot be changed. This is a common pattern in financial systems to prevent audit issues.

7. **Failed completed transactions**: A transaction that was `completed` can be marked as `failed` (e.g., a bank reversal). The recovery credit compensates for this.

---

## How to Run

### Prerequisites
- Node.js >= 14.x
- npm

### Installation
```bash
cd "User_payout_management system"
npm install
```

### Start the Server
```bash
npm start
# or
node src/server.js
```
Server runs on `http://localhost:3000`. API base: `http://localhost:3000/api`.

### Run the Seed Script
```bash
npm run seed
```
This creates 1 user ("John Doe") and 3 pending sales at ₹40 each — matching the assignment's reference data.

### Quick Test with curl
```bash
# Create user
curl -X POST http://localhost:3000/api/users -H "Content-Type: application/json" -d '{"name":"John Doe","id":"user1"}'

# Create sales
curl -X POST http://localhost:3000/api/sales -H "Content-Type: application/json" -d '{"userId":"user1","brand":"BrandA","earnings":40}'

# Run advance payout job
curl -X POST http://localhost:3000/api/jobs/advance-payout

# Check balance
curl http://localhost:3000/api/users/user1/balance
```

---

## How to Test

```bash
npm test
```

### Test Coverage (46 tests across 6 suites)

| Suite | Tests | Covers |
|-------|-------|--------|
| `workedExample.test.js` | 3 | Exact assignment scenario: 3 sales → advance → reconcile → ₹68 |
| `advancePayout.test.js` | 8 | Idempotency (2x/5x runs), zero earnings, UNIQUE constraint |
| `reconciliation.test.js` | 8 | Approve/reject, idempotency, no-advance scenarios, zero earnings |
| `withdrawal.test.js` | 7 | 24h cooldown, insufficient balance, concurrency, ledger tracking |
| `recovery.test.js` | 5 | Failed recovery, idempotent re-recovery, no money loss |
| `edgeCases.test.js` | 12 | All 9 documented edge cases + timer isolation + multi-user |

---

## Worked Example

Matches the assignment exactly:

```
Step 1: 3 pending sales, ₹40 each
        Total pending earnings = ₹120

Step 2: Advance payout job runs
        Advance = 10% of each sale = ₹4 per sale
        Total advance = ₹12

Step 3: Reconciliation
        Sale 1 → rejected  │ advance ₹4 → adjustment −₹4
        Sale 2 → approved  │ earnings ₹40 − advance ₹4 = final payout ₹36
        Sale 3 → approved  │ earnings ₹40 − advance ₹4 = final payout ₹36

Step 4: Total post-reconciliation payout
        −4 + 36 + 36 = ₹68 ✓

Ledger view:
        +4 (advance) +4 (advance) +4 (advance) = +12
        −4 (adjustment for rejected sale)
        +36 (final payout) +36 (final payout) = +72
        Total balance = 12 − 4 + 72 = ₹80
        (₹12 was already advanced, ₹68 is the remaining)
```

---

## Project Structure

```
User_payout_management system/
├── package.json
├── jest.config.js
├── .gitignore
├── README.md
├── src/
│   ├── app.js                          # Express app setup
│   ├── server.js                       # Entry point
│   ├── seed.js                         # Reference data loader
│   ├── db/
│   │   └── Database.js                 # In-memory DB with constraints
│   ├── models/
│   │   ├── User.js
│   │   ├── Sale.js
│   │   ├── AdvancePayout.js
│   │   └── PayoutTransaction.js
│   ├── repositories/
│   │   ├── UserRepository.js
│   │   ├── SaleRepository.js
│   │   ├── AdvancePayoutRepository.js
│   │   └── PayoutTransactionRepository.js
│   ├── services/
│   │   ├── AdvancePayoutService.js
│   │   ├── ReconciliationService.js
│   │   ├── WithdrawalService.js
│   │   ├── RecoveryService.js
│   │   └── BalanceService.js
│   ├── controllers/
│   │   ├── SaleController.js
│   │   ├── AdminController.js
│   │   ├── JobController.js
│   │   ├── UserController.js
│   │   └── PayoutController.js
│   └── routes/
│       └── index.js
└── tests/
    ├── setup.js
    ├── workedExample.test.js
    ├── advancePayout.test.js
    ├── reconciliation.test.js
    ├── withdrawal.test.js
    ├── recovery.test.js
    └── edgeCases.test.js
```
#   U s e r - p a y o u t - m a n a g e m e n t - s y s t e m  
 