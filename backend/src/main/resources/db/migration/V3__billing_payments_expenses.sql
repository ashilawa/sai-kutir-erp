-- V3: charge heads, billing, receipts, bank accounts, vendors, expenses, Tally, audit.

CREATE TABLE charge_heads (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  code               text NOT NULL,
  name               text NOT NULL,
  calc_type          text NOT NULL DEFAULT 'FIXED' CHECK (calc_type IN ('FIXED','PER_SQFT')),
  income_account_id  bigint NOT NULL,
  gst_applicable     boolean NOT NULL DEFAULT false,
  gst_rate           numeric(5,2) NOT NULL DEFAULT 0 CHECK (gst_rate >= 0 AND gst_rate <= 100),
  hsn_sac            text,
  is_recurring       boolean NOT NULL DEFAULT true,   -- included in cycle bills
  is_active          boolean NOT NULL DEFAULT true,
  sort_order         int NOT NULL DEFAULT 0,
  UNIQUE (society_id, id),
  UNIQUE (society_id, code),
  FOREIGN KEY (society_id, income_account_id) REFERENCES accounts (society_id, id)
);

-- Rate resolution (most specific wins): property override > property type > default (both null).
CREATE TABLE charge_rates (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id      bigint NOT NULL REFERENCES societies(id),
  charge_head_id  bigint NOT NULL,
  property_type   text CHECK (property_type IN ('FLAT','SHOP','OFFICE','HALL')),
  property_id     bigint,
  rate            numeric(12,4) NOT NULL CHECK (rate >= 0),
  effective_from  date NOT NULL DEFAULT date '2000-01-01',
  effective_to    date,
  FOREIGN KEY (society_id, charge_head_id) REFERENCES charge_heads (society_id, id),
  FOREIGN KEY (society_id, property_id)    REFERENCES properties (society_id, id)
);
CREATE INDEX charge_rates_head_idx ON charge_rates (society_id, charge_head_id);

CREATE TABLE billing_cycles (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  financial_year_id  bigint NOT NULL,
  name               text NOT NULL,
  frequency          text NOT NULL CHECK (frequency IN ('MONTHLY','QUARTERLY')),
  period_start       date NOT NULL,
  period_end         date NOT NULL,
  bill_date          date NOT NULL,
  due_date           date NOT NULL,
  status             text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','GENERATED','CLOSED')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (society_id, id),
  UNIQUE (society_id, name),
  FOREIGN KEY (society_id, financial_year_id) REFERENCES financial_years (society_id, id)
);

CREATE TABLE bills (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id        bigint NOT NULL REFERENCES societies(id),
  billing_cycle_id  bigint,
  property_id       bigint NOT NULL,
  bill_no           text NOT NULL,
  bill_type         text NOT NULL DEFAULT 'REGULAR' CHECK (bill_type IN ('REGULAR','ADHOC','OPENING')),
  bill_date         date NOT NULL,
  due_date          date NOT NULL,
  subtotal          numeric(14,2) NOT NULL DEFAULT 0,
  cgst              numeric(14,2) NOT NULL DEFAULT 0,
  sgst              numeric(14,2) NOT NULL DEFAULT 0,
  igst              numeric(14,2) NOT NULL DEFAULT 0,
  total             numeric(14,2) NOT NULL DEFAULT 0,
  paid_amount       numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PARTIAL','PAID','CANCELLED')),
  journal_entry_id  bigint,
  remarks           text,
  created_by        bigint REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  UNIQUE (society_id, bill_no),
  FOREIGN KEY (society_id, billing_cycle_id) REFERENCES billing_cycles (society_id, id),
  FOREIGN KEY (society_id, property_id)      REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, journal_entry_id) REFERENCES journal_entries (society_id, id)
);
CREATE UNIQUE INDEX bills_cycle_property_uq ON bills (society_id, billing_cycle_id, property_id)
  WHERE billing_cycle_id IS NOT NULL AND status <> 'CANCELLED';
CREATE INDEX bills_property_idx ON bills (society_id, property_id, status);

CREATE TABLE bill_items (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  bill_id            bigint NOT NULL,
  charge_head_id     bigint,
  income_account_id  bigint NOT NULL,
  description        text NOT NULL,
  quantity           numeric(12,4) NOT NULL DEFAULT 1,
  rate               numeric(12,4) NOT NULL DEFAULT 0,
  amount             numeric(14,2) NOT NULL,
  gst_rate           numeric(5,2) NOT NULL DEFAULT 0,
  cgst               numeric(14,2) NOT NULL DEFAULT 0,
  sgst               numeric(14,2) NOT NULL DEFAULT 0,
  hsn_sac            text,
  FOREIGN KEY (society_id, bill_id)           REFERENCES bills (society_id, id),
  FOREIGN KEY (society_id, charge_head_id)    REFERENCES charge_heads (society_id, id),
  FOREIGN KEY (society_id, income_account_id) REFERENCES accounts (society_id, id)
);
CREATE INDEX bill_items_bill_idx ON bill_items (society_id, bill_id);

CREATE TABLE bank_accounts (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id        bigint NOT NULL REFERENCES societies(id),
  display_name      text NOT NULL,
  bank_name         text,
  account_number    text,
  ifsc              text,
  upi_vpa           text,
  ledger_account_id bigint NOT NULL,
  is_default        boolean NOT NULL DEFAULT false,
  is_active         boolean NOT NULL DEFAULT true,
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, ledger_account_id) REFERENCES accounts (society_id, id)
);

CREATE TABLE payments (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  property_id        bigint NOT NULL,
  receipt_no         text NOT NULL,
  payment_date       date NOT NULL,
  amount             numeric(14,2) NOT NULL CHECK (amount > 0),
  mode               text NOT NULL CHECK (mode IN ('CASH','UPI','NEFT','CHEQUE','OTHER')),
  reference_no       text,
  bank_account_id    bigint,
  allocated_amount   numeric(14,2) NOT NULL DEFAULT 0,
  status             text NOT NULL DEFAULT 'RECORDED' CHECK (status IN ('RECORDED','VERIFIED','CANCELLED')),
  remarks            text,
  journal_entry_id   bigint,
  created_by         bigint REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  UNIQUE (society_id, receipt_no),
  FOREIGN KEY (society_id, property_id)      REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, bank_account_id)  REFERENCES bank_accounts (society_id, id),
  FOREIGN KEY (society_id, journal_entry_id) REFERENCES journal_entries (society_id, id)
);
CREATE INDEX payments_property_idx ON payments (society_id, property_id);
CREATE UNIQUE INDEX payments_upi_ref_uq ON payments (society_id, mode, reference_no)
  WHERE reference_no IS NOT NULL AND mode IN ('UPI','NEFT') AND status <> 'CANCELLED';

CREATE TABLE payment_allocations (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  payment_id  bigint NOT NULL,
  bill_id     bigint NOT NULL,
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  FOREIGN KEY (society_id, payment_id) REFERENCES payments (society_id, id),
  FOREIGN KEY (society_id, bill_id)    REFERENCES bills (society_id, id)
);
CREATE INDEX payment_allocations_bill_idx ON payment_allocations (society_id, bill_id);

CREATE TABLE vendors (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  name        text NOT NULL,
  category    text,
  phone       text,
  email       text,
  gstin       text,
  pan         text,
  address     text,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (society_id, id),
  UNIQUE (society_id, name)
);

CREATE TABLE expenses (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id          bigint NOT NULL REFERENCES societies(id),
  vendor_id           bigint,
  expense_account_id  bigint NOT NULL,
  expense_date        date NOT NULL,
  invoice_no          text,
  description         text NOT NULL,
  amount              numeric(14,2) NOT NULL CHECK (amount > 0),   -- before GST
  cgst                numeric(14,2) NOT NULL DEFAULT 0,
  sgst                numeric(14,2) NOT NULL DEFAULT 0,
  total               numeric(14,2) NOT NULL,
  status              text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','PAID','CANCELLED')),
  approved_by         bigint REFERENCES users(id),
  approved_at         timestamptz,
  paid_on             date,
  payment_mode        text CHECK (payment_mode IN ('CASH','UPI','NEFT','CHEQUE','OTHER')),
  payment_reference   text,
  bank_account_id     bigint,
  journal_entry_id    bigint,
  payment_entry_id    bigint,
  created_by          bigint REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, vendor_id)          REFERENCES vendors (society_id, id),
  FOREIGN KEY (society_id, expense_account_id) REFERENCES accounts (society_id, id),
  FOREIGN KEY (society_id, bank_account_id)    REFERENCES bank_accounts (society_id, id),
  FOREIGN KEY (society_id, journal_entry_id)   REFERENCES journal_entries (society_id, id),
  FOREIGN KEY (society_id, payment_entry_id)   REFERENCES journal_entries (society_id, id)
);
CREATE INDEX expenses_date_idx ON expenses (society_id, expense_date);

CREATE TABLE tally_ledger_mappings (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  account_id         bigint NOT NULL,
  tally_ledger_name  text NOT NULL,
  tally_group        text,
  UNIQUE (society_id, account_id),
  UNIQUE (society_id, tally_ledger_name),
  FOREIGN KEY (society_id, account_id) REFERENCES accounts (society_id, id)
);

CREATE TABLE tally_sync_logs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  direction   text NOT NULL CHECK (direction IN ('EXPORT','IMPORT')),
  from_date   date,
  to_date     date,
  file_name   text,
  status      text NOT NULL DEFAULT 'DONE' CHECK (status IN ('DONE','FAILED','PARTIAL')),
  summary     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  bigint REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id   bigint REFERENCES societies(id),
  user_id      bigint REFERENCES users(id),
  action       text NOT NULL,
  entity_type  text,
  entity_id    bigint,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_society_idx ON audit_logs (society_id, created_at DESC);
