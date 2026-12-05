-- V2: double-entry accounting. Journal tables are append-only.

CREATE TABLE accounts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id    bigint NOT NULL REFERENCES societies(id),
  code          text NOT NULL,
  name          text NOT NULL,
  account_type  text NOT NULL CHECK (account_type IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')),
  parent_id     bigint,
  property_id   bigint,                 -- set for per-unit receivable sub-ledgers
  tally_group   text,                   -- default Tally group for export, e.g. 'Sundry Debtors'
  is_system     boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  UNIQUE (society_id, id),
  UNIQUE (society_id, code),
  FOREIGN KEY (society_id, parent_id)   REFERENCES accounts (society_id, id),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id)
);
CREATE UNIQUE INDEX accounts_property_uq ON accounts (society_id, property_id) WHERE property_id IS NOT NULL;

CREATE TABLE number_sequences (
  society_id        bigint NOT NULL REFERENCES societies(id),
  seq_key           text NOT NULL,
  financial_year_id bigint NOT NULL DEFAULT 0,
  next_value        bigint NOT NULL,
  PRIMARY KEY (society_id, seq_key, financial_year_id)
);

CREATE FUNCTION next_number(p_society bigint, p_key text, p_fy bigint DEFAULT 0)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  INSERT INTO number_sequences (society_id, seq_key, financial_year_id, next_value)
  VALUES (p_society, p_key, p_fy, 2)
  ON CONFLICT (society_id, seq_key, financial_year_id)
  DO UPDATE SET next_value = number_sequences.next_value + 1
  RETURNING next_value - 1 INTO v;
  RETURN v;
END $$;

CREATE TABLE journal_entries (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  financial_year_id  bigint NOT NULL,
  entry_no           bigint NOT NULL,
  entry_date         date NOT NULL,
  voucher_type       text NOT NULL CHECK (voucher_type IN ('BILL','RECEIPT','PAYMENT','JOURNAL','CONTRA','EXPENSE','OPENING')),
  narration          text,
  source_type        text,
  source_id          bigint,
  reverses_entry_id  bigint,
  created_by         bigint REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  UNIQUE (society_id, financial_year_id, voucher_type, entry_no),
  FOREIGN KEY (society_id, financial_year_id) REFERENCES financial_years (society_id, id),
  FOREIGN KEY (society_id, reverses_entry_id) REFERENCES journal_entries (society_id, id)
);
CREATE INDEX journal_entries_date_idx ON journal_entries (society_id, entry_date);
CREATE INDEX journal_entries_source_idx ON journal_entries (society_id, source_type, source_id);

CREATE TABLE journal_lines (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id   bigint NOT NULL REFERENCES societies(id),
  entry_id     bigint NOT NULL,
  account_id   bigint NOT NULL,
  property_id  bigint,                  -- denormalised for fast unit ledger queries
  debit        numeric(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit       numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  narration    text,
  CHECK ((debit > 0) <> (credit > 0)),
  FOREIGN KEY (society_id, entry_id)    REFERENCES journal_entries (society_id, id),
  FOREIGN KEY (society_id, account_id)  REFERENCES accounts (society_id, id),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id)
);
CREATE INDEX journal_lines_entry_idx    ON journal_lines (society_id, entry_id);
CREATE INDEX journal_lines_account_idx  ON journal_lines (society_id, account_id);
CREATE INDEX journal_lines_property_idx ON journal_lines (society_id, property_id) WHERE property_id IS NOT NULL;

-- Append-only: no updates or deletes on posted journals. Corrections are reversal entries.
CREATE FUNCTION forbid_journal_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Journal records are immutable; post a reversal entry instead';
END $$;
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_journal_change();
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_journal_change();

-- Every journal entry must balance (checked at commit time).
CREATE FUNCTION check_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d numeric; c numeric;
BEGIN
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0) INTO d, c
  FROM journal_lines WHERE society_id = NEW.society_id AND entry_id = NEW.entry_id;
  IF d <> c THEN
    RAISE EXCEPTION 'Journal entry % is not balanced (debit %, credit %)', NEW.entry_id, d, c;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_journal_balanced();

-- Every property automatically gets its own receivable sub-ledger under 1200.
CREATE FUNCTION create_property_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_parent bigint; v_label text;
BEGIN
  v_label := coalesce(NEW.wing || '-', '') || NEW.unit_no;
  SELECT id INTO v_parent FROM accounts WHERE society_id = NEW.society_id AND code = '1200';
  INSERT INTO accounts (society_id, code, name, account_type, parent_id, property_id, tally_group, is_system)
  VALUES (NEW.society_id, '1200-' || v_label, 'Unit ' || v_label, 'ASSET', v_parent, NEW.id, 'Sundry Debtors', true);
  RETURN NEW;
END $$;
CREATE TRIGGER properties_create_account AFTER INSERT ON properties
  FOR EACH ROW EXECUTE FUNCTION create_property_account();
