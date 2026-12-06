# GrihaSetu — Architecture

GrihaSetu is a multi-society accounting and management platform for co-operative housing societies.
One deployment serves many societies; each society's data is isolated in the database itself.

## 1. Big picture

```mermaid
flowchart LR
  subgraph Users
    R[Residents<br/>owners · co-owners · family]
    C[Committee<br/>Chairman · Secretary · Treasurer · Accountant · Auditor]
    P[Platform admin]
  end
  subgraph Web["React SPA (Vite, MUI, TanStack Query)"]
    M["/member/*"]
    A["/admin/*"]
    PL["/platform/*"]
  end
  subgraph API["Spring Boot 3 · Java 21 (modular monolith)"]
    AUTH[auth / security<br/>JWT · OTP · rate limits]
    ADM[admin<br/>billing · accounting · approvals]
    MEM[member portal]
    PLAT[platform console]
    NOTIF[notify<br/>outbox + worker]
  end
  DB[(PostgreSQL 16<br/>RLS · accounting functions)]
  SMTP[[SMTP server]]
  SMS[[SMS gateway]]
  R --> M
  C --> A
  P --> PL
  M & A & PL -->|HTTPS + Bearer JWT| API
  API --> DB
  NOTIF --> SMTP
  NOTIF --> SMS
```

* **Modular monolith.** One Spring Boot application, packages by business area:
  `auth`, `security`, `platform`, `admin`, `member`, `notice`, `helpdesk`, `registers`, `notify`, `common`, `config`.
  Each package could become its own service later; today one deployable keeps operations simple.
* **One tenant = one housing society.** Every society-owned table carries `society_id`, with composite
  foreign keys `(society_id, id)` and PostgreSQL Row-Level Security.
* **Accounting rules live in PostgreSQL functions** (`create_bill`, `generate_cycle_bills`, `record_payment`,
  `approve_expense`, `approve_adjustment`, `post_journal`, `post_external`, `set_opening_balance_items` …)
  so every multi-row posting is one atomic transaction. Controllers authorise, validate and call them.
* **Double-entry ledger.** Bills, receipts, expenses, adjustments and imports post balanced journal entries.
  Each unit has its own receivable sub-ledger; balances are always derived from journal lines, never stored.
  Journals are append-only (triggers); corrections are reversal entries.

## 2. Backend modules

| Package | Responsibility |
|---|---|
| `auth` | Password sign-in, OTP sign-in, password reset, self-registration, society selection (`AuthController`, `OtpService`) |
| `security` | `JwtService`, `JwtAuthFilter` (per-request DB re-check), `TenantContext`, `RateLimiter` |
| `config` | Spring Security rules and headers, tenant-stamping DataSource, production safety check |
| `platform` | Platform console: societies, plans, templates, per-society sign-in / SMS / registration switches, delivery stats |
| `admin` | Society back office: units, members, billing, receipts, expenses, accounting, migration, reports, users, approvals, approval rules |
| `member` | Resident portal: own units, bills, ledger, payments, family requests |
| `notice`, `helpdesk` | Notice board (with e-mail), complaint tickets |
| `registers` | AMC contracts and investments (FD / RD / bonds) with renew / withdraw / cancel; due alerts and the daily committee e-mail digest (`DueAlertService`) |
| `notify` | **Shared notification service**: outbox table, background worker, SMTP and SMS adapters, delivery log |
| `common` | Audit log, account helpers, SMTP transport, configuration helpers |

## 3. Request flow and tenancy

```mermaid
sequenceDiagram
  participant B as Browser
  participant F as JwtAuthFilter
  participant C as Controller
  participant DS as TenantAwareDataSource
  participant PG as PostgreSQL (RLS)
  B->>F: GET /api/admin/bills (Bearer token: sub, sid, tv)
  F->>PG: user active? token_version = tv? member of society sid? society ACTIVE?
  PG-->>F: role = TREASURER
  F->>C: authorities ROLE_TREASURER, TenantContext = sid
  C->>DS: borrow connection
  DS->>PG: set_config('app.current_society_id', sid)
  C->>PG: select ... from bills
  PG-->>C: only rows where society_id = current_society_id()
```

1. Sign-in (`/api/auth/login` or `/api/auth/otp/verify`) returns a login-only token and the user's societies.
2. `/api/auth/select-society` re-checks membership and returns a society-scoped token.
3. Every request: the token is verified, then the **database** is asked whether the user is still active, the
   token has not been revoked (`token_version`), the membership is active and the society is ACTIVE. The role
   comes from the database, never from the token.
4. The connection is stamped with the society id; Row-Level Security filters every query.

## 4. Identity, onboarding and multi-society

* **One login per person** (`users`), unique e-mail, optional mobile. A person can belong to **many
  societies** with a different role in each (`society_users`), and can own or live in **several units** in each
  (`members` ↔ `property_members` with relation OWNER / CO_OWNER / FAMILY / TENANT).
* **Two onboarding paths**
  1. *Portal (committee):* add the member and unit, then "Create login" (temporary password) — or add
     committee logins in Settings → Users & access.
  2. *Self-registration:* the resident picks the society, unit and relation (owner, co-owner or family),
     verifies their e-mail with a code, and creates an `access_requests` row. An existing GrihaSetu user
     registering in a second society proves ownership with their current password.
* **Approval decides the relation.** The approver checks the society register, picks the exact unit and sets
  OWNER / CO_OWNER / FAMILY. Only then is the member linked to the unit and given `MEMBER` access.
* Owners can also request family access from their profile; that goes through the same approval queue.

## 5. Approval control (maker / checker)

Configured per society in **Settings → Approval rules** (Super admin / Admin only), stored in `approval_policies`:

| Item | Default approvers | Configurable |
|---|---|---|
| Owner / co-owner access | Super admin, Admin, Chairman, Secretary | approver roles, maker / checker, 1–3 approvals |
| Family access | same | same |
| Expense vouchers | Super admin, Admin, Chairman, Treasurer | + amount threshold for extra approvals |
| Bill adjustments (credit / debit notes) | Super admin, Admin, Chairman, Secretary, Treasurer | + amount threshold |

* Each approval is a row in `approval_votes` (who, role, when). The item is finalised (journal posted /
  access granted) only when the required number of **distinct** approvers have signed.
* Maker / checker: the person who created the item cannot approve it.
* Saving a rule is refused if fewer active users hold the chosen roles than the approvals required.
* Auditor, Committee member and Member roles can never approve.

## 6. Notification service (shared by all societies)

```mermaid
flowchart LR
  A[Bill e-mail · reminder · notice · OTP] -->|same DB transaction| O[(notification_outbox)]
  W[NotificationWorker<br/>every 5 s + instant kick for OTP] -->|FOR UPDATE SKIP LOCKED| O
  W -->|EMAIL| S[SMTP]
  W -->|SMS| G[SMS gateway adapter]
  W -->|retry 1, 5, 30 min → FAILED| O
  L[Settings → Notifications<br/>delivery log + retry] --> O
```

* **Outbox pattern:** a message is written in the same transaction as the business change, so a rolled-back
  bill never sends an e-mail and a sent e-mail always has a matching record.
* **Worker:** claims rows with `FOR UPDATE SKIP LOCKED` (safe with several app instances), retries with
  back-off, marks FAILED after 4 attempts, recovers rows stuck in SENDING.
* **Channels:** SMTP (any provider: SES, SendGrid, Gmail app password) and an SMS adapter
  (`app.sms.provider=webhook`, HTTPS POST with bearer token — adapt for MSG91 / Twilio / Gupshup). Indian
  commercial SMS needs a DLT-registered sender id and templates (`NotificationTemplates`).
* **Privacy:** society messages are only visible to that society (RLS); OTP messages have no society and their
  text is blanked as soon as they are sent.
* **Platform control:** the platform admin enables SMS alerts per society (SMS costs money).

## 7. AMC and investment reminders

* An AMC contract or an investment with a maturity date is **due** from *alert window* days (default 60, set in
  Settings → Notifications) before its end / maturity date, and stays due — overdue included — until it is
  renewed, withdrawn or cancelled. Renewing closes the old row and creates a new one, so history is kept.
* **In-app:** dashboard card, a bell with the count in the top bar, and a reminder pop-up shown once after each
  sign-in to committee roles (plus a desktop notification if the browser allows it).
* **E-mail (optional):** a daily 7:30 digest through the outbox to active committee members, when an item first
  enters the window, at 45 / 30 / 15 / 7 / 3 / 1 days, on the day, and weekly while overdue.
* **WhatsApp:** setting reserved (`due_alert_whatsapp`); enabled once a WhatsApp Business API adapter is added to
  the notification service as another channel.

## 8. Sign-in methods

| Method | Default | Controlled by |
|---|---|---|
| E-mail or mobile + password | **On** | platform admin, per society |
| One-time code by e-mail | Off | platform admin, per society (needs SMTP) |
| One-time code by SMS | Off | platform admin, per society (needs SMS gateway) |
| Password reset by e-mail code | On when SMTP is configured | platform |

A user may use a method if **any** of their active societies allows it. Platform admins, and residents
waiting for approval, can always use a password. Details in [security-design.md](security-design.md).

## 9. Data model (main groups)

| Group | Tables |
|---|---|
| Platform | `societies` (+ sign-in / SMS / registration switches), `subscription_plans`, `society_subscriptions`, `charge_templates` |
| Identity | `users`, `society_users`, `otp_challenges`, `access_requests`, `approval_policies`, `approval_votes` |
| Society structure | `society_settings`, `unit_types`, `wings`, `properties`, `members`, `property_members`, `vehicles`, `parking_slabs` |
| Billing | `charge_heads`, `charge_rates`, `billing_schemes`, `billing_cycles`, `bills`, `bill_items`, `proforma_bills`, `bill_adjustments`, `bill_deferments`, `property_charge_exclusions`, `meter_readings`, non-member billing |
| Money in / out | `payments`, `payment_allocations`, `payment_claims`, `payment_reminders`, `bank_accounts`, `vendors`, `expenses` |
| Ledger | `financial_years`, `accounts`, `journal_entries`, `journal_lines`, `number_sequences`, Tally mappings / logs |
| Engagement | `notices`, `tickets`, `ticket_comments`, `notification_outbox` |
| Registers | `amc_contracts`, `investments` (each renewal is a new row linked by `renewed_from`); alert settings on `society_settings` |
| Audit | `audit_logs` (business actions per society; sign-in events at platform level) |

See [database-design.md](database-design.md) for keys and RLS.

## 10. Roles

| Role | Can do |
|---|---|
| Super admin | Everything in the society, including granting Super admin and approval rules |
| Admin | Everything except granting / removing Super admin |
| Chairman / Secretary / Treasurer | Run the society; approve per approval rules |
| Accountant | Billing, receipts, expenses (approves only if the rules allow) |
| Auditor / Committee member | Read-only |
| Member | Own units only (member portal) |
| Platform admin | Platform console only; no society data without a society role |

## 11. Deployment

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| N[Nginx / load balancer<br/>TLS, static SPA]
  N -->|/api| J1[App instance 1]
  N -->|/api| J2[App instance 2]
  J1 & J2 --> PG[(PostgreSQL 16<br/>daily pg_dump + PITR)]
  J1 & J2 --> SMTP[[SMTP]]
  J1 & J2 --> SMS[[SMS gateway]]
```

* Configuration is by environment variables only (`JWT_SECRET`, `OTP_SECRET`, `DB_*`, `SPRING_MAIL_*`,
  `APP_MAIL_FROM`, `SMS_*`, `CORS_ORIGINS`, `FORWARD_HEADERS=native`, `APP_PRODUCTION=true`).
* With `APP_PRODUCTION=true` the app refuses to start if any development default is still set.
* With more than one instance, move the in-memory rate limiter to Redis (or enforce limits at the gateway too).
