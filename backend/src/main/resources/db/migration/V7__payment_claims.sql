-- V7: members pay by UPI to the society account, then submit the UTR here;
-- the accountant verifies it against the bank statement and confirms (which records the receipt).

CREATE TABLE payment_claims (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id    bigint NOT NULL REFERENCES societies(id),
  property_id   bigint NOT NULL,
  amount        numeric(14,2) NOT NULL CHECK (amount > 0),
  utr           text NOT NULL,
  paid_on       date NOT NULL,
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CONFIRMED','REJECTED')),
  submitted_by  bigint REFERENCES users(id),
  payment_id    bigint,
  reviewed_by   bigint REFERENCES users(id),
  reviewed_at   timestamptz,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, payment_id)  REFERENCES payments (society_id, id)
);
CREATE INDEX payment_claims_status_idx ON payment_claims (society_id, status);
CREATE UNIQUE INDEX payment_claims_utr_uq ON payment_claims (society_id, utr) WHERE status <> 'REJECTED';

ALTER TABLE payment_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_claims
  USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());
