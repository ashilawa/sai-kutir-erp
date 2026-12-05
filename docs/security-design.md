# Security design

## Tenant isolation (defence in depth)
1. **Authorisation per request** — role checked against the database on every call, not trusted from the token.
2. **Society-scoped queries** — every query filters `society_id`.
3. **Composite foreign keys** — `(society_id, id)` references make cross-society links impossible
   (a bill of society B cannot point at a property of society A).
4. **Row-Level Security** — `ENABLE` + `FORCE` on every society table; policy
   `society_id = current_society_id()`. The runtime role `society_app` is not a superuser and not the owner.
   With no society set, no tenant rows are visible.
5. **Automated test** — `infrastructure/postgres/tests/engine_test.sql` attempts cross-society reads/writes.

## Other controls
* Passwords hashed with BCrypt; identical error for unknown user / wrong password.
* JWT HS256, 8 h expiry (`JWT_EXPIRY_MINUTES`); **set `JWT_SECRET` (32+ chars) in production**.
* Society suspension and user removal take effect immediately (membership re-checked each request).
* Money is `numeric(14,2)`; journals are append-only (trigger) and must balance (checked in function and by a deferred constraint trigger).
* Audit log for every state-changing business action.
* Member portal: a member can only read units linked to their own member record.

## Before going live (not done yet)
* Login rate limiting / lockout, password reset by email/SMS.
* HTTPS and security headers (terminate TLS at Nginx), restrict CORS to the real domain.
* Rotate the seeded passwords; set `SEED_ENABLED=false` after first run.
* Store tokens in HttpOnly cookies instead of `sessionStorage` if XSS risk needs to be reduced further.
* Automated daily `pg_dump` backups, tested restore.
* Independent security review.
