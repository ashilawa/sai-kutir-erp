# GrihaSetu — society management

*Bridging homes & society.* Maintenance billing, accounts, notices and complaints for housing societies. Multi-society (SaaS-ready) from day one;
**Sai Kutir CHS** is the first customer.

## Features

- **Platform console** — onboard any number of societies with a 4-step wizard: society type (residential, mixed,
  commercial, row houses or any name you give), unit types (Flat, Shop, Office, Showroom… any name, grouped as
  residential / commercial / other), wings or buildings, billing frequency, GST, a starting charge template and a brand colour.
- **Flexible charge heads** — fixed, rate × sq ft, % of another head (e.g. non-occupancy = 10% of maintenance),
  per-vehicle parking, interest on arrears, manual. Rates per month or per bill, per unit type or per unit,
  restricted to tenanted / owner-occupied units, GST optional or "always" (ignoring the ₹7,500 exemption).
- **Parking from vehicles** — each unit's registered cars and two-wheelers become separate bill lines,
  with different rates for the 1st, 2nd and 3rd vehicle, plus GST.
- **Bill preview** and a printable tax-invoice format with basis per line, CGST/SGST, previous dues or advance,
  amount in words, last receipt, notes, UPI ID and bank details.
- **Help desk** — residents raise complaints from their phone; the committee assigns, replies (or adds internal notes) and resolves.
- **Notice board** — publish to everyone, one wing or one unit type, pin notices, and optionally email them.
- **Access roles** — the first login created when a society is onboarded is its **Super admin**. Roles:
  Super admin (everything, incl. granting / removing Super admin; a society always keeps at least one),
  Admin (everything except Super admin), Chairman / Secretary (run the society, approve residents),
  Treasurer (finance and settings), Accountant (bills, receipts, expenses), Auditor (read-only), Committee member (read-only admin view) and Member
  (own units only). A free-text designation (Chairman, Joint Secretary…) is shown next to the role.
- **Owner self-registration** — owners and co-owners sign up at `/register` with mobile and email (both required);
  the committee approves them under **Approvals**. People sign in with email *or* mobile.
- **Family access** — owners add family members from **My profile & family**; after the society approves, the family
  member gets a view-only login for that unit. Owners can also add their own vehicles.
- **Change of ownership** — **Units → unit → Change ownership** moves out the old owners on the sale date (their
  logins lose access), adds the new owners, and keeps old bills in the previous owner's name. **Move out** ends a
  single person's link. Units whose owner is not a member (e.g. unsold flats) can be billed to a builder / other name.
- **Billing hub** (`/admin/billing`) — every billing task in one place, grouped as
  *Setup* (billing schemes, charge heads & rates, billing notes with invoice logo & bank details, invoice numbering, bill preview),
  *Generate* (bill scheduler, generate bills, proforma bills, post bills, ad hoc bills for one or many units),
  *Collect* (receipts entry, import receipts from CSV, send bill emails, payment reminders, bill adjustments, approve vouchers),
  *Review* (bill register, current outstanding with ageing, already paid, cancelled bills, deferment list, parking data) and
  *Non-members* (items and billing for outsiders — hall hire, tower rent, hoardings).
- **Billing schemes** — separate setups per group of unit types (e.g. Residential = flats, Commercial = shops/offices),
  each with its own charge heads, frequency, cycles and bill notes. Heads without a scheme bill every unit.
- **Sinking / repair fund on construction cost** — calc type "% p.a. of construction cost" with a legal minimum
  (0.25% sinking fund, 0.75% repairs & maintenance under the model bye-laws). Cost = area × construction cost per sq ft,
  set inside the charge head (society rate, optionally per unit type); billed pro-rata per cycle. Metered heads bill readings × rate.
- **Scheduler & proforma** — plan a year of cycles and let them generate on their bill date (daily 06:15), as final or
  proforma bills; proforma drafts are reviewed and then posted. Cancelling a bill reverses its journal and re-applies receipts.
- **Resident onboarding** — Members/ownership → *Onboard residents (CSV)* reads the `Resident_Data_Upload.csv` format
  (block, flat, BHK, area, owners joined with "&", parking, mobile, email, SELF / LETOUT / VACANT, tenant) with a preview step.
- **Managing committee** — list of office bearers with title and app role, editable per row; add or remove members.
  The *Committee member (view)* role gives read-only access to the admin portal.
- **Branding** — the sidebar always shows the GrihaSetu app logo; the society's logo and name sit in the top bar and on
  printed bills. Upload or change it under Billing → Billing notes (or Settings → Notices & branding). Each section shows a
  faint watermark icon matching the menu.
- **GST treatment per charge head** — *Non-taxable* (electricity, water, property tax), *Taxable above the monthly limit*
  (the heads in this group are added up per month; above ₹7,500 GST applies to their whole amount) or *Always taxable*
  (non-occupancy, legal). Invoices show Taxable / Non-taxable value columns and "CGST @ 9% on Sr. No. …" lines, plus the
  default bank account's details for online payment.
- **Charge-head templates** — save the current heads (with rates, GST treatment, schemes and vehicle rates) as a named
  template, then re-apply or delete it alongside the built-in templates.
- **Invoice numbering** — set the bill / receipt prefix and the starting number for the year (e.g. continue from the last
  manual invoice); it can only move past numbers already used.
- **Sample runs** — generate a cycle's bills for selected units only (e.g. committee members' flats); the rest of the cycle stays open.
- **Accounting** (`/admin/accounting`) — journal, payment, receipt and contra vouchers with multi-line debit / credit across any
  account head, reference and party, and reversal for corrections; cash book and bank books with running balance;
  account heads (add ledgers under asset, liability, income, expense, capital); and members' **opening balances**
  (arrears become an OB/… bill, advances a credit, offset to 3900 Opening Balance Adjustment).
- **Tenancy & per-unit charges** — Units → unit → *Edit unit* records whether the unit is rented, the tenant and the
  let-out from / until dates. Tenant-only heads (e.g. non-occupancy) are billed pro-rata from the month the unit was let out
  ("× 2/3 months let out (from 15-Feb-2027)"). The unit's *Charges & tenancy* tab switches individual heads off for that unit only.
- **Late payment interest** (Billing → Setup → Late payment interest) — choose how interest is worked out: per calendar month
  late (paid after the due date in the same month = 1 month, next month = 2 …), per 30 days late, daily, on the overdue balance
  at each bill, a flat late fee, or none; plus rate, grace days, a minimum amount and optional interest on interest. A worked
  example shows the result. Interest is added to the next bill with the months charged per bill in the line's basis.
- **One-page bills** — bills print on a single A4 page in a compact layout; longer bills are scaled to fit.
- **Parking import** (Billing → Review → Parking data → *Import parking*) — CSV with unit, type, vehicle number, model, slot,
  billable; preview first; existing numbers are updated or moved; optionally remove vehicles of those units not in the file.
  The page's *Export* produces a file in the same format.
- **Roles & responsibilities** — Settings → Users & access shows a table of what each role can view or change.
- **Billing cycles** — when every bill of a cycle is cancelled the cycle goes back to Draft, so it can be regenerated
  (final or proforma) or deleted.
- **Migration — head-wise opening balances** (Accounting → Opening balances) — per unit (*Head-wise*) or for all units from a CSV
  template (one column per charge head, plus interest on arrears, CGST, SGST, other arrears and advance). Interest lines never attract
  further interest. GST lines are carried as amounts, not reported as GST again. A due date sets when interest starts. When members' ledger balances
  are already imported from Tally, the breakdown can be recorded without an accounting entry.
- **Tally import** (Accounting → Import from Tally) — Tally XML (masters: ledgers with groups and opening balances; day book: vouchers) or a CSV
  ledger list. Ledgers are matched by name, similar name or group, and member ledgers ("K-0502 …") to units; the rest are created under their Tally group.
  Each mapping can be changed in the preview. Vouchers are de-duplicated by Tally GUID; earlier financial years are created as needed.
- **Balance sheet and income & expenditure** (Reports) — built from the ledger by Tally group, with the previous year alongside. Two layouts:
  the traditional two-column one and a vertical one with numbered schedules (ledger-wise, fixed-asset movement, member-wise dues and advances).
  Print / PDF and Excel export. Any balance left in 3900 Opening Balance Adjustment is flagged.
- **Navigation** — the Billing and Accounting sub-menus open inside the main sidebar, so the page itself uses the full width.

| Part | Tech |
|---|---|
| `backend/` | Spring Boot 3.3, Java 21, Spring Security + JWT, Spring JDBC, Flyway |
| `frontend/` | React 18 + TypeScript + Vite + MUI (admin, member and platform portals in one responsive app) |
| `infrastructure/` | Docker Compose: PostgreSQL 16 + pgAdmin |
| `docs/` | Architecture, database design, security design, roadmap |

## Run it locally

Prerequisites: JDK 21, Maven 3.9+, Node 20+, Docker Desktop.

```bash
# 1. Database (creates the schema owner + the restricted runtime role)
cd infrastructure
cp .env.example .env        # optional: change the passwords
docker compose up -d        # if 5432 is taken by a local PostgreSQL: DB_PORT=5440 docker compose up -d

# 2. Backend  (http://localhost:8080) — runs Flyway migrations on start and seeds first-run logins
cd ../backend
mvn spring-boot:run         # with DB_PORT=5440 above: DB_URL=jdbc:postgresql://localhost:5440/society mvn spring-boot:run

# 3. Frontend (http://localhost:5173)
cd ../frontend
npm install
npm run dev
```

First-run logins (created only when the tables are empty — **change these passwords**):

| Who | Email | Password |
|---|---|---|
| Platform admin | `platform@erp.local` | `ChangeMe@123` |
| Sai Kutir CHS Super admin (Chairman) | `chairman@saikutir.local` | `ChangeMe@123` |

### Optional: e-mail, SMS and one-time-code sign-in

All e-mail and SMS (bills, reminders, notices, sign-in codes) goes through one shared outbox and is retried
automatically; see **Settings → Notifications** for the delivery log. Nothing is sent until a provider is set:

```bash
# E-mail (any SMTP: Amazon SES, SendGrid, Gmail app password …)
export SPRING_MAIL_HOST=smtp.example.com SPRING_MAIL_PORT=587
export SPRING_MAIL_USERNAME=... SPRING_MAIL_PASSWORD=...
export SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH=true SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE=true
export APP_MAIL_FROM="Society Office <office@example.com>"

# SMS (optional): HTTPS POST {"to","message","sender"} with a bearer token
export SMS_PROVIDER=webhook SMS_WEBHOOK_URL=https://... SMS_WEBHOOK_TOKEN=... SMS_SENDER_ID=...

# Local development only: print messages to the backend log instead of sending them
export NOTIFY_DEV_LOG=true
```

Password sign-in is on by default. The platform admin switches on e-mail / SMS one-time codes, online
registration and SMS alerts per society under **Platform → society → Sign-in & notifications**. Who may approve
resident access, expenses and adjustments is set in **Settings → Approval rules**.

For production also set `APP_PRODUCTION=true`, `JWT_SECRET`, `OTP_SECRET`, `CORS_ORIGINS` and
`FORWARD_HEADERS=native` (behind a proxy); the app refuses to start with development defaults.
See [docs/architecture.md](docs/architecture.md) and [docs/security-design.md](docs/security-design.md).

pgAdmin: http://localhost:5050 (admin@local.dev / admin_dev_pw; add a server with host `postgres`, user `society_owner`).

## First steps in the app (as the Super admin)

1. **Settings**: check the profile, unit types and wings (Structure), billing & GST rules, brand colour and bank account / UPI ID.
2. **Units → Import CSV** (`unit_no,wing,floor,type,area_sqft,owner_name,owner_phone,owner_email`; type is a unit-type code or name) or add units one by one. Add vehicles on each unit's **Vehicles** tab.
3. **Billing setup → Charge heads**: apply a template or add heads. The **Current rate** column shows what is charged today;
   use **Change rate** (amount, ₹/sq ft or %, e.g. non-occupancy 10%) or **Set vehicle rates** (1st car, 2nd car…) to change it
   from a chosen date. Use **Preview a bill** to check a unit.
4. **Billing setup → Billing cycles**: create the quarter (or month), then **Generate bills**.
5. **Settings → Users & access**: add committee logins and assign roles. Share the `/register` link with owners and
   approve them under **Approvals** (or use **Members → Create login** for members who have mobile and email on record).
6. Members pay via UPI and submit the UTR; **Receipts → UPI claims → Confirm** books the receipt.

## Tests of the accounting engine

`infrastructure/postgres/tests/` has a SQL test that exercises billing, GST, receipts, advances, expenses,
trial balance and the tenant-isolation rules against a migrated scratch database. See `docs/database-design.md`.

## Status

See `docs/roadmap.md`. Tally export/import, receipt cancellation/reversal and financial-year close are the next stages.
