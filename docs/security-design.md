# Security design

## 1. Tenant isolation (defence in depth)
1. **Authorisation per request** — user status, token version, society membership, society status and role are
   checked against the database on every call, never trusted from the token.
2. **Society-scoped queries** — every query filters `society_id`.
3. **Composite foreign keys** — `(society_id, id)` references make cross-society links impossible.
4. **Row-Level Security** — `ENABLE` + `FORCE` on every society table; policy `society_id = current_society_id()`.
   The runtime role `society_app` is neither superuser nor owner. With no society set, no tenant rows are visible.
   `notification_outbox` adds a worker-only read path (`app.notify_worker`) and never exposes platform (OTP) rows
   to a society session.
5. **Automated test** — `infrastructure/postgres/tests/engine_test.sql` attempts cross-society reads/writes.

## 2. Authentication

| Control | Implementation |
|---|---|
| Password storage | BCrypt; minimum 8 characters with a letter and a digit; max 128 |
| Account enumeration | Same message for unknown user and wrong password; BCrypt runs against a dummy hash for unknown users; OTP / reset requests always answer "if the account exists…" |
| Brute force | Per-IP and per-login sliding-window limits on sign-in, OTP, reset and registration (HTTP 429); 5 wrong passwords lock password sign-in for 15 minutes |
| One-time codes | 6 digits from `SecureRandom`; only an HMAC-SHA256 (keyed with `OTP_SECRET`) is stored; 10-minute expiry; single use; 5 wrong tries; a new code cancels the old one; resend after 60 s, max 5 per hour per destination, 20 per hour per IP; the code text is removed from the outbox after sending |
| Sign-in methods | Password / e-mail OTP / SMS OTP switched per society by the platform admin; at least one must stay on |
| Tokens | JWT HS256, 8 h expiry; claims `sub`, `pa`, `sid`, `tv`; `users.token_version` bump revokes every token (password change, reset, "sign out on all devices") |
| Registration | E-mail ownership verified by code (when e-mail is configured); access only after committee approval; an existing login joining another society must prove its password |
| Audit | Sign-in success / failure / lock, OTP sent / refused / failed, password change / reset, access requests: platform-level `audit_logs` rows with IP address |

## 3. Authorisation and accounting control
* Role gates at URL level (`SecurityConfig`) and method level (`@PreAuthorize`); Auditor and Committee member are
  read-only by design.
* **Approval rules** per society (approver roles, maker / checker, 1–3 approvals, amount threshold) for resident
  access, expenses and bill adjustments; each approval recorded in `approval_votes`.
* Money is `numeric(14,2)`; journals are append-only (trigger) and must balance (function check + deferred
  constraint trigger). Corrections are reversal entries; imports are idempotent (`external_id`).
* Every state-changing business action is written to `audit_logs`.

## 4. Transport and platform hardening
* Response headers: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS on HTTPS.
* CORS limited to `CORS_ORIGINS`; error responses never include stack traces.
* No in-memory Spring user store; authentication is JWT only.
* **Production safety check:** with `APP_PRODUCTION=true` the app refuses to start if the JWT / OTP secret, seed
  password, database password or CORS origin is a development default, or if the dev notification log is on.
* Behind a proxy set `FORWARD_HEADERS=native` so rate limits and audit see the real client IP.

## 5. Payment gateway readiness (future feature)
Designed so a gateway (Razorpay, Cashfree, PayU …) can be added without weakening the books:
1. **Hosted checkout only** — card / UPI details never touch our servers (PCI DSS SAQ-A scope).
2. **Server creates the order** from the bill balance; the client never sends the amount.
3. **Webhook is the source of truth** — verify the HMAC signature with the gateway secret, check amount, currency
   and order id, then post through `record_payment` in one transaction.
4. **Idempotency** — unique gateway payment id on `payments` (same pattern as `journal_entries.external_id`),
   so retries and duplicate webhooks never double-post.
5. **Separate secrets** per environment, stored outside the repo; webhook endpoint rate-limited and IP-allow-listed
   where the gateway publishes ranges.
6. **Daily reconciliation** of gateway settlements against bank receipts; refunds as reversal entries with approval.
7. Payment and refund events written to the audit log and notified through the outbox.

## 6. Before going live
* HTTPS everywhere (TLS at Nginx / load balancer); real domain in `CORS_ORIGINS`.
* Set `APP_PRODUCTION=true`, strong `JWT_SECRET` (48+ chars) and `OTP_SECRET`; `SEED_ENABLED=false` after first run.
* Configure SMTP (SPF, DKIM, DMARC on the sending domain) and, if needed, an SMS gateway with DLT templates.
* With several app instances, move rate-limit counters to Redis.
* Consider HttpOnly cookies instead of `sessionStorage` for tokens if XSS risk needs reducing further.
* Automated daily `pg_dump` + point-in-time recovery, tested restore.
* Dependency scanning in CI and an independent security review / penetration test before taking payments.
