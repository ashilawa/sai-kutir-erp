# Roadmap

| Stage | Scope | State |
|---|---|---|
| 0 Foundation | Repo, Docker Postgres, Spring Boot, React | Done (not yet run on your machine) |
| 1 Database design | Schema, RLS, accounting functions, SQL tests | Done and tested on PostgreSQL 16 |
| 2 Multi-tenant security | Login, society switching, roles, platform admin | Code written, needs your testing |
| 3 Society operations | Units (CSV import), members, owners/tenants, member logins | Code written, needs your testing |
| 4 Financial engine | Charge heads, rates, cycles, bulk bills, GST, receipts, advances, UPI claims, ledger | Code written; SQL engine tested |
| 5 Expenses & reports | Vendors, expenses with approval, dashboard, defaulters, trial balance, audit log | Code written, needs your testing |
| 6 Tally | Ledger / voucher import with mapping, opening balances | Import done; export planned |
| 7 Financial controls | Cancellation by reversal, interest on arrears, opening balances, income & expenditure, balance sheet, configurable approval rules (maker / checker) | Done; FY close planned |
| 8 Launch | Shared notification service (e-mail / SMS outbox), OTP sign-in, password reset, lock-out, security headers | Done |
| 8b Go-live | Real SMTP / SMS provider, HTTPS, backups, deployment, security review | **Next** |
| 9 SaaS | Subscriptions & limits, payment gateway (see security-design §5), WhatsApp channel, native mobile app | Later |
