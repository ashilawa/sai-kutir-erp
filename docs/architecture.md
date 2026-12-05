# Architecture

* **Modular monolith** — one Spring Boot application, packages by business area
  (`platform`, `auth`/`security`, `admin`, `member`, `common`). Extract services only when scale demands it.
* **One tenant = one housing society.** All society-owned tables carry `society_id`.
* **Accounting rules live in PostgreSQL functions** (`create_bill`, `generate_cycle_bills`, `record_payment`,
  `approve_expense`, `pay_expense`, `post_journal`) so every multi-row posting is a single atomic transaction
  and can be tested directly in SQL. Spring controllers authorise, validate and call them.
* **Double-entry ledger.** Every bill, receipt and expense posts a balanced journal entry. Each unit has its own
  receivable sub-ledger (account `1200-<unit>`). A unit's balance is always derived from the ledger, never stored.
  Journal rows are append-only; corrections are reversal entries.
* **Frontend** — one React app, three areas: `/admin/*` (Chairman, Secretary, Treasurer, Accountant, Auditor),
  `/member/*` (owners and tenants, mobile-first) and `/platform/*` (platform admin). It works as a PWA shell
  (manifest) — offline support is a later step.

## Request flow

1. `POST /api/auth/login` → login-only token + list of the user's societies.
2. `POST /api/auth/select-society` → server re-checks membership, returns a society-scoped token.
3. Each request: `JwtAuthFilter` verifies the token, **re-checks in the database** that the user is still an
   active member of an ACTIVE society (role comes from the database), and sets `TenantContext`.
4. `TenantAwareDataSource` stamps every borrowed connection with `app.current_society_id`.
5. PostgreSQL Row-Level Security allows only that society's rows.

## Roles

| Role | Admin portal |
|---|---|
| Chairman, Secretary, Treasurer, Accountant | read + write (approvals: Chairman/Treasurer; users: Chairman/Secretary) |
| Auditor | read-only |
| Member | member portal only (own units) |
| Platform admin | `/api/platform/*` only — no access to a society's data without a society role |
