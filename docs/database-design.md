# Database design

Migrations: `backend/src/main/resources/db/migration` (Flyway, run as the schema owner).

| File | Contents |
|---|---|
| V1 | platform tables (`societies`, `subscription_plans`, `society_subscriptions`, `users`, `society_users`), society settings, financial years, `properties`, `members`, `property_members` |
| V2 | `accounts`, `journal_entries`, `journal_lines` (append-only, balance-checked), number sequences, auto per-unit receivable account |
| V3 | `charge_heads`, `charge_rates`, `billing_cycles`, `bills`, `bill_items`, `bank_accounts`, `payments`, `payment_allocations`, `vendors`, `expenses`, Tally mapping/log tables, `audit_logs` |
| V4 | Row-Level Security, `v_property_balance` view, runtime grants, subscription plans |
| V5 | `seed_society_defaults()` — settings, financial year, chart of accounts, charge heads for a new society |
| V6 | accounting engine functions |
| V7 | `payment_claims` (member-submitted UPI payments awaiting verification) |

```mermaid
erDiagram
  societies ||--o{ society_users : has
  users ||--o{ society_users : belongs
  societies ||--o{ properties : owns
  societies ||--o{ financial_years : has
  properties ||--o{ property_members : "linked to"
  members ||--o{ property_members : "linked to"
  properties ||--|| accounts : "unit receivable ledger"
  accounts ||--o{ journal_lines : posted
  journal_entries ||--|{ journal_lines : contains
  financial_years ||--o{ journal_entries : in
  billing_cycles ||--o{ bills : generates
  properties ||--o{ bills : billed
  bills ||--|{ bill_items : has
  charge_heads ||--o{ charge_rates : priced
  charge_heads ||--o{ bill_items : "charged as"
  properties ||--o{ payments : pays
  payments ||--o{ payment_allocations : "applied to"
  bills ||--o{ payment_allocations : settled
  properties ||--o{ payment_claims : "UPI claim"
  vendors ||--o{ expenses : supplies
  bank_accounts ||--|| accounts : "ledger account"
  expenses }o--|| accounts : "expense head"
```

## Posting rules

| Event | Journal |
|---|---|
| Bill | Dr unit receivable (total) · Cr income/fund heads · Cr CGST payable · Cr SGST payable |
| Receipt | Dr bank (or cash for CASH) · Cr unit receivable (whole amount; surplus becomes an advance = credit balance) |
| Expense approved | Dr expense head · Dr GST input credit · Cr sundry creditors |
| Expense paid | Dr sundry creditors · Cr bank/cash |

## GST rule implemented
GST is charged on a charge head only if the society is GST-registered **and** the head is GST-applicable **and**
the unit's monthly amount for GST-applicable heads exceeds the threshold (default ₹7,500; setting
`gst_monthly_threshold`). Intra-state only (CGST + SGST). **Confirm the treatment with your CA before enabling.**

## Running the SQL tests
```bash
createdb scratch && for f in backend/src/main/resources/db/migration/V*.sql; do psql -d scratch -v ON_ERROR_STOP=1 -f $f; done
psql -d scratch -c "ALTER ROLE society_app LOGIN PASSWORD 'x'"
PGPASSWORD=x DB=scratch OWNER=<owner-user> infrastructure/postgres/tests/run_tests.sh
```
Expected: totals balance (22220.00 = 22220.00), society B sees 0 rows of society A, and the six `expect ERROR` cases fail as shown.
