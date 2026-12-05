# Society ERP

Maintenance billing and accounts for housing societies. Multi-society (SaaS-ready) from day one;
**Sai Kutir CHS** is the first customer.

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
docker compose up -d

# 2. Backend  (http://localhost:8080) — runs Flyway migrations on start and seeds first-run logins
cd ../backend
mvn spring-boot:run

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

pgAdmin: http://localhost:5050 (admin@local.dev / admin_dev_pw; add a server with host `postgres`, user `society_owner`).

## First steps in the app (as the chairman)

1. **Settings → Bank accounts**: add the society account and its UPI ID.
2. **Units → Import CSV** (`unit_no,wing,floor,type,area_sqft,owner_name,owner_phone,owner_email`) or add units one by one.
3. **Billing setup → Charge heads**: set rates (per month) — e.g. Maintenance per sq ft for flats, a different rate for shops.
4. **Billing setup → Billing cycles**: create April, then **Generate bills**.
5. **Members → Create login** so members can sign in on their phones.
6. Members pay via UPI and submit the UTR; **Receipts → UPI claims → Confirm** books the receipt.

## Tests of the accounting engine

`infrastructure/postgres/tests/` has a SQL test that exercises billing, GST, receipts, advances, expenses,
trial balance and the tenant-isolation rules against a migrated scratch database. See `docs/database-design.md`.

## Status

See `docs/roadmap.md`. Tally export/import, interest on arrears, receipt cancellation/reversal and
financial-year close are the next stages.
