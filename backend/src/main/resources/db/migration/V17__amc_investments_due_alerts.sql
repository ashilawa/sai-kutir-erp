-- V17: AMC (annual maintenance contract) register, investment register (FD / RD / bonds …) and due-date alerts.
-- Generic structure only: no society data.

-- ------------------------------------------------------------------ alert settings
ALTER TABLE society_settings
  ADD COLUMN due_alert_days     int     NOT NULL DEFAULT 60 CHECK (due_alert_days BETWEEN 7 AND 180),
  ADD COLUMN due_alert_email    boolean NOT NULL DEFAULT false,   -- daily e-mail reminder to committee members
  ADD COLUMN due_alert_whatsapp boolean NOT NULL DEFAULT false;   -- reserved: used once a WhatsApp API is integrated

-- ------------------------------------------------------------------ AMC contracts
CREATE TABLE amc_contracts (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id       bigint NOT NULL REFERENCES societies(id),
  title            text NOT NULL,                       -- e.g. "Lift maintenance"
  category         text NOT NULL DEFAULT 'OTHER',
  vendor_id        bigint,
  vendor_name      text,                                -- free text when the vendor is not in the vendor list
  contract_no      text,
  start_date       date NOT NULL,
  end_date         date NOT NULL,
  amount           numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  payment_terms    text NOT NULL DEFAULT 'ANNUAL' CHECK (payment_terms IN ('ANNUAL','HALF_YEARLY','QUARTERLY','MONTHLY','ONE_TIME')),
  contact          text,
  notes            text,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RENEWED','CANCELLED')),
  renewed_from     bigint,
  closed_at        timestamptz,
  closed_by        bigint REFERENCES users(id),
  close_note       text,
  last_alert_on    date,
  created_by       bigint REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  CHECK (end_date >= start_date),
  FOREIGN KEY (society_id, vendor_id) REFERENCES vendors (society_id, id),
  FOREIGN KEY (society_id, renewed_from) REFERENCES amc_contracts (society_id, id)
);
CREATE INDEX amc_contracts_due_idx ON amc_contracts (society_id, status, end_date);

-- ------------------------------------------------------------------ investments
CREATE TABLE investments (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id       bigint NOT NULL REFERENCES societies(id),
  inv_type         text NOT NULL DEFAULT 'FD' CHECK (inv_type IN ('FD','RD','BOND','MUTUAL_FUND','POST_OFFICE','OTHER')),
  institution      text NOT NULL,                       -- bank / post office / fund house
  branch           text,
  reference_no     text,                                -- FD receipt / folio number
  principal        numeric(14,2) NOT NULL CHECK (principal > 0),
  interest_rate    numeric(6,3) CHECK (interest_rate >= 0),
  interest_payout  text NOT NULL DEFAULT 'CUMULATIVE' CHECK (interest_payout IN ('CUMULATIVE','MONTHLY','QUARTERLY','HALF_YEARLY','YEARLY')),
  start_date       date NOT NULL,
  maturity_date    date,                                -- null for open-ended investments (no alert)
  maturity_amount  numeric(14,2) CHECK (maturity_amount >= 0),
  auto_renew       boolean NOT NULL DEFAULT false,
  notes            text,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RENEWED','WITHDRAWN','CANCELLED')),
  renewed_from     bigint,
  closed_on        date,
  closed_amount    numeric(14,2),
  closed_at        timestamptz,
  closed_by        bigint REFERENCES users(id),
  close_note       text,
  last_alert_on    date,
  created_by       bigint REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  CHECK (maturity_date IS NULL OR maturity_date >= start_date),
  FOREIGN KEY (society_id, renewed_from) REFERENCES investments (society_id, id)
);
CREATE INDEX investments_due_idx ON investments (society_id, status, maturity_date);

-- ------------------------------------------------------------------ RLS
ALTER TABLE amc_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE amc_contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON amc_contracts USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());
ALTER TABLE investments ENABLE ROW LEVEL SECURITY;
ALTER TABLE investments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON investments USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON amc_contracts, investments TO society_app;
