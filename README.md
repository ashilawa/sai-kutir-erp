# SocietyHub — Society ERP

Maintenance billing, accounts, notices and complaints for housing societies. Multi-society (SaaS-ready) from day one;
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
  amount in words, last receipt, notes, UPI ID and signatures.
- **Help desk** — residents raise complaints from their phone; the committee assigns, replies (or adds internal notes) and resolves.
- **Notice board** — publish to everyone, one wing or one unit type, pin notices, and optionally email them.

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
| Sai Kutir CHS chairman | `chairman@saikutir.local` | `ChangeMe@123` |

### Optional: emailing notices

Email is off unless a mail server is configured. Set these before starting the backend, then switch on
**Settings → Notices & branding → Allow sending notices by email**:

```bash
export SPRING_MAIL_HOST=smtp.example.com SPRING_MAIL_PORT=587
export SPRING_MAIL_USERNAME=... SPRING_MAIL_PASSWORD=...
export SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH=true SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE=true
export APP_MAIL_FROM="Society Office <office@example.com>"
```

pgAdmin: http://localhost:5050 (admin@local.dev / admin_dev_pw; add a server with host `postgres`, user `society_owner`).

## First steps in the app (as the chairman)

1. **Settings**: check the profile, unit types and wings (Structure), billing & GST rules, brand colour and bank account / UPI ID.
2. **Units → Import CSV** (`unit_no,wing,floor,type,area_sqft,owner_name,owner_phone,owner_email`; type is a unit-type code or name) or add units one by one. Add vehicles on each unit's **Vehicles** tab.
3. **Billing setup → Charge heads**: apply a template or add heads, then set rates and parking slabs. Use **Preview a bill** to check a unit.
4. **Billing setup → Billing cycles**: create the quarter (or month), then **Generate bills**.
5. **Members → Create login** so members can sign in on their phones.
6. Members pay via UPI and submit the UTR; **Receipts → UPI claims → Confirm** books the receipt.

## Tests of the accounting engine

`infrastructure/postgres/tests/` has a SQL test that exercises billing, GST, receipts, advances, expenses,
trial balance and the tenant-isolation rules against a migrated scratch database. See `docs/database-design.md`.

## Status

See `docs/roadmap.md`. Tally export/import, receipt cancellation/reversal and financial-year close are the next stages.
