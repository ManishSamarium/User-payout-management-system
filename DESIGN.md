# User Payout Management System — Low-Level Design & Implementation Plan

## Problem Summary

Build a payout management system where:
- Sales enter as `pending`, receive a one-time 10% advance payout
- Admin reconciles sales to `approved` or `rejected`
- Final payouts are calculated per-sale after reconciliation
- Users can withdraw once every 24 hours
- Failed payouts are recovered back to withdrawable balance

---

## 1. Entity-Relationship Design

```mermaid
erDiagram
    USER {
        string id PK
        string name
        string email
        datetime createdAt
    }

    SALE {
        string id PK
        string userId FK
        string brand
        float earnings
        string status "pending | approved | rejected"
        datetime createdAt
        datetime reconciledAt "null until reconciled"
    }

    ADVANCE_PAYOUT {
        string id PK
        string saleId FK "UNIQUE — enforces one-advance-per-sale at DB layer"
        string userId FK
        float amount
        string status "initiated | transferred | failed | cancelled | recovered"
        datetime createdAt
        datetime updatedAt
    }

    PAYOUT_TRANSACTION {
        string id PK
        string userId FK
        string type "advance | final_payout | recovery_credit | withdrawal"
        string referenceId "saleId or advancePayoutId that originated this"
        string referenceType "sale | advance_payout"
        float amount "positive = credit, negative = debit"
        string status "initiated | completed | failed | cancelled | recovered"
        datetime createdAt
        datetime updatedAt
    }

    USER ||--o{ SALE : "has"
    USER ||--o{ ADVANCE_PAYOUT : "receives"
    USER ||--o{ PAYOUT_TRANSACTION : "owns"
    SALE ||--o| ADVANCE_PAYOUT : "may have one"
    SALE ||--o{ PAYOUT_TRANSACTION : "generates"
    ADVANCE_PAYOUT ||--o{ PAYOUT_TRANSACTION : "linked to"
```

### Key Schema Decisions

| Decision | Choice | Justification |
|---|---|---|
| **Balance storage** | **Ledger-derived** (sum of completed transactions) | Auditability — every ₹ has a paper trail. No mutable balance field that can drift. Slightly slower reads but correct by construction. |
| **One-advance-per-sale** | **UNIQUE constraint on `ADVANCE_PAYOUT.saleId`** | Prevents duplicates at the data layer, not just application logic. Even concurrent job runs cannot create two rows. |
| **Transaction amounts** | **Signed amounts** (positive = money in, negative = money out) | Simplifies balance calculation: `SUM(amount) WHERE status = 'completed'`. Withdrawals are negative, credits are positive. |
| **Reconciliation tracking** | **`reconciledAt` timestamp on Sale** | Null means not yet reconciled. Non-null means already done. Idempotent: re-reconciling a reconciled sale is a no-op. |

---

## 2. State Machines

### Sale Status

```
pending ──► approved   (via reconciliation)
pending ──► rejected   (via reconciliation)
```

No further transitions allowed. `reconciledAt` is set on first transition; subsequent calls are rejected as no-ops.

### Advance Payout Status

```
initiated ──► transferred   (payout succeeded)
initiated ──► failed        (payout failed at bank)
initiated ──► cancelled     (admin cancelled)
failed ───► recovered       (amount credited back)
cancelled ─► recovered      (amount credited back)
```

### Payout Transaction Status

```
initiated ──► completed   (success)
initiated ──► failed      (failure)
failed ────► recovered    (recovery credit created)
cancelled ──► recovered   (recovery credit created)
```

---

## 3. Class / Module Design

```
src/
├── models/              # Data shapes & validation
│   ├── User.js
│   ├── Sale.js
│   ├── AdvancePayout.js
│   └── PayoutTransaction.js
├── repositories/        # Data access layer (in-memory DB with constraint enforcement)
│   ├── BaseRepository.js
│   ├── UserRepository.js
│   ├── SaleRepository.js
│   ├── AdvancePayoutRepository.js
│   └── PayoutTransactionRepository.js
├── services/            # Business logic
│   ├── AdvancePayoutService.js
│   ├── ReconciliationService.js
│   ├── WithdrawalService.js
│   ├── RecoveryService.js
│   └── BalanceService.js
├── controllers/         # Express route handlers
│   ├── SaleController.js
│   ├── AdminController.js
│   ├── JobController.js
│   ├── UserController.js
│   └── PayoutController.js
├── routes/              # Express route definitions
│   └── index.js
├── db/                  # In-memory database with constraint support
│   └── Database.js
├── seed.js              # Seed script for reference data
├── app.js               # Express app setup
└── server.js            # Entry point
tests/
├── advancePayout.test.js
├── reconciliation.test.js
├── withdrawal.test.js
├── recovery.test.js
├── balance.test.js
├── edgeCases.test.js
└── workedExample.test.js
```

### Service Responsibilities

| Service | Responsibility |
|---|---|
| `AdvancePayoutService` | Finds all eligible pending sales (no existing advance), creates `AdvancePayout` row + `PayoutTransaction` row atomically. Uses unique constraint to guarantee idempotency. |
| `ReconciliationService` | Transitions a sale to `approved`/`rejected`. Calculates final payout per sale. Creates final payout transaction. Idempotent via `reconciledAt` check. |
| `WithdrawalService` | Checks 24h cooldown, calculates withdrawable balance, creates withdrawal transaction (negative amount). Uses atomic "claim" to prevent concurrent double-withdrawal. |
| `RecoveryService` | Transitions a failed/cancelled payout to `recovered` state. Creates a positive `recovery_credit` transaction. Idempotent — already-recovered transactions are no-ops. |
| `BalanceService` | Derives current balance by summing all `completed` transactions for a user. Provides breakdown by type. |

---

## 4. API Design

### Sales

#### `POST /sales`
Create a new sale.
```json
// Request
{ "userId": "user1", "brand": "BrandX", "earnings": 40 }

// Response 201
{ "id": "sale_1", "userId": "user1", "brand": "BrandX", "earnings": 40, "status": "pending", "createdAt": "..." }
```

---

### Admin

#### `POST /admin/sales/:id/reconcile`
Reconcile a sale (approve or reject).
```json
// Request
{ "status": "approved" }

// Response 200
{
  "sale": { "id": "sale_1", "status": "approved", "reconciledAt": "..." },
  "finalPayout": { "amount": 36, "advanceDeducted": 4 }
}

// If already reconciled → 200 with message "Sale already reconciled", no side effects
// If sale not found → 404
```

---

### Jobs

#### `POST /jobs/advance-payout`
Trigger the advance payout job (simulates cron).
```json
// Response 200
{
  "processed": 3,
  "skipped": 0,
  "failed": 0,
  "details": [
    { "saleId": "sale_1", "advanceAmount": 4, "status": "transferred" },
    { "saleId": "sale_2", "advanceAmount": 4, "status": "transferred" },
    { "saleId": "sale_3", "advanceAmount": 4, "status": "transferred" }
  ]
}

// Second run → processed: 0, skipped: 3
```

---

### Users

#### `POST /users/:id/withdraw`
Attempt a withdrawal.
```json
// Request
{ "amount": 68 }

// Response 200
{ "transactionId": "txn_7", "amount": 68, "status": "completed", "withdrawableBalance": 0 }

// If within 24h cooldown → 429 { "error": "Withdrawal restricted. Next allowed at: ..." }
// If insufficient balance → 400 { "error": "Insufficient balance. Available: ₹X" }
```

#### `GET /users/:id/balance`
Get current withdrawable balance + breakdown.
```json
// Response 200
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
  "lastWithdrawalAt": null
}
```

#### `GET /users/:id/transactions`
Full ledger for the user.
```json
// Response 200
{
  "userId": "user1",
  "transactions": [
    { "id": "txn_1", "type": "advance", "amount": 4, "status": "completed", "referenceId": "sale_1", "createdAt": "..." },
    ...
  ]
}
```

---

### Payouts

#### `POST /payouts/:transactionId/mark-failed`
Simulate a failed/cancelled payout and trigger recovery.
```json
// Request
{ "reason": "bank_transfer_failed" }

// Response 200
{
  "originalTransaction": { "id": "txn_1", "status": "failed" },
  "recoveryTransaction": { "id": "txn_8", "type": "recovery_credit", "amount": 4, "status": "completed" }
}
```

---

## 5. Idempotency & Concurrency Strategy

### Advance Payout Idempotency

1. **UNIQUE constraint** on `AdvancePayout.saleId` — the database physically cannot store two advance rows for the same sale.
2. **Atomic claim pattern**: The service attempts to INSERT the advance payout row. If the unique constraint rejects it, the sale is skipped (already processed). No "check-then-insert" race condition.
3. **Job-level idempotency**: Running `POST /jobs/advance-payout` any number of times produces the same final state.

### Reconciliation Idempotency

1. **`reconciledAt` guard**: If `sale.reconciledAt` is non-null, the reconciliation call returns success with "already reconciled" — no duplicate final payout transactions.
2. **Status immutability**: Once a sale is `approved` or `rejected`, its status never changes again.

### Withdrawal Concurrency

1. **Atomic balance check + transaction creation**: The withdrawal service reads balance and creates the withdrawal transaction in a single synchronized operation (in-memory lock / DB transaction equivalent).
2. **24h check uses `lastWithdrawalAt`** timestamp from the most recent *completed* withdrawal transaction.

---

## 6. Edge Cases — Explicit Handling

| # | Edge Case | Handling |
|---|---|---|
| 1 | **Advance payout job runs twice on same pending sale** | UNIQUE constraint on `AdvancePayout.saleId` rejects the duplicate INSERT. Job reports it as "skipped". |
| 2 | **Reconciliation on a sale that never got an advance** | Final payout = full earnings (approved) or ₹0 adjustment (rejected, no advance to recover). No crash — advance amount defaults to 0. |
| 3 | **Reconciliation runs twice on same sale** | `reconciledAt` guard: second call is a no-op returning "already reconciled". |
| 4 | **Sale earnings = ₹0** | Advance = 10% of 0 = ₹0. We skip creating advance payout for zero-amount (no point). Final payout = ₹0. Handled gracefully. |
| 5 | **User has zero pending sales when advance job runs** | Job returns `{ processed: 0, skipped: 0 }`. No errors. |
| 6 | **Withdrawal attempted before 24h elapsed** | Server checks `lastWithdrawalAt`. Returns 429 with next-allowed timestamp. |
| 7 | **Payout fails after being initiated — must not lose money** | State machine: `initiated → failed`. Recovery service creates a `recovery_credit` transaction, crediting the amount back. Idempotent — recovering an already-recovered transaction is a no-op. |
| 8 | **Negative final payout for a user** | Rejected advances create negative adjustment transactions. User's balance can go negative. They cannot withdraw until future approved payouts bring balance positive. Negative balance is carried forward, never "forgiven". |
| 9 | **Concurrent withdrawal requests (double-submit)** | In-memory mutex per user ensures only one withdrawal processes at a time. Second request either fails (insufficient balance after first succeeds) or is blocked by 24h cooldown set by the first. |

---

## 7. Key Design Decisions & Trade-offs

### Ledger-Based Balance vs. Mutable Balance Field

**Choice: Ledger-based (derived balance)**

| Aspect | Ledger-Based | Mutable Field |
|---|---|---|
| Auditability | ✅ Every ₹ traceable | ❌ Balance can drift silently |
| Consistency | ✅ Balance = SUM(transactions) by definition | ⚠️ Must keep field in sync — bug-prone |
| Performance | ⚠️ Requires SUM query on reads | ✅ O(1) read |
| Recovery | ✅ Replay from ledger | ❌ Hard to reconstruct |

For a payout system handling real money, auditability wins. Performance cost is negligible for our scale; in production we'd add a materialized view or cache.

### Recovery Credit & 24h Cooldown

**Assumption: A recovery credit does NOT reset the 24h withdrawal timer.**

Rationale: The 24h cooldown is a fraud/abuse prevention mechanism tied to the *act of withdrawing*. A recovery credit is a system-initiated correction, not a user-initiated withdrawal. If a recovery credit reset the timer, a user whose payout failed at 11pm could be blocked from their legitimate next-day withdrawal. The credit simply increases their available balance; the cooldown timer only advances when the user actually initiates and completes a withdrawal.

### In-Memory Store with Relational Semantics

Using an in-memory store but enforcing:
- UUID-based primary keys
- Foreign key references (validated on insert)
- UNIQUE constraints (e.g., `AdvancePayout.saleId`)
- Transactional semantics via synchronous operations + per-user locks

This lets us demonstrate production-grade data access patterns without requiring a database server.

### Advance Payout Amount: Per-Sale, Not Per-Batch

The advance is calculated as 10% of each individual sale's earnings, applied per-sale. This matches the worked example: 3 sales × ₹40 × 10% = ₹4 each. The advance is tracked per-sale for clean reconciliation.

---

## 8. Worked Example Verification

Per the assignment:

| Step | Sales State | Advance | Final |
|---|---|---|---|
| 3 pending sales, ₹40 each | `pending × 3` | — | — |
| Advance job runs | Each gets ₹4 advance | ₹12 total | — |
| Reconcile: sale_1 rejected | `rejected` | ₹4 was paid | Adjustment: −₹4 |
| Reconcile: sale_2 approved | `approved` | ₹4 was paid | Payout: ₹40 − ₹4 = ₹36 |
| Reconcile: sale_3 approved | `approved` | ₹4 was paid | Payout: ₹40 − ₹4 = ₹36 |
| **Total final payout** | | | **−4 + 36 + 36 = ₹68** |

The test suite will assert this exact sequence and result.

---

## 9. Verification Plan

### Automated Tests (Jest)

```bash
npm test
```

Tests cover:
1. **Worked example** — exact reproduction of the assignment's 3-sale scenario
2. **Advance idempotency** — job runs twice, no duplicate payouts
3. **Reconciliation idempotency** — reconcile twice, no double adjustments
4. **Zero-earnings sale** — handled gracefully
5. **No pending sales** — job runs clean
6. **24h withdrawal restriction** — blocked and allowed at correct times
7. **Failed payout recovery** — amount credited back exactly once
8. **Negative balance** — user cannot withdraw
9. **Concurrent withdrawals** — only one succeeds
10. **Reconciliation without advance** — full earnings as final payout

### Manual Verification

- Start the server, run the seed script, hit all endpoints via curl/Postman
- Verify balance breakdown matches expected values at each step

---

## 10. Project Structure

```
User_payout_management system/
├── package.json
├── .gitignore
├── README.md
├── jest.config.js
├── src/
│   ├── app.js
│   ├── server.js
│   ├── seed.js
│   ├── db/
│   │   └── Database.js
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
    ├── balance.test.js
    └── edgeCases.test.js
```
