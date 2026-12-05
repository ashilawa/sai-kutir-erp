-- V11: billing schemes (separate residential / commercial setups), funds as % of construction cost,
-- metered charges, proforma -> post, bill cancellation, credit / debit adjustments, deferments,
-- payment reminders, bill e-mails, non-member billing, and the management committee.

-- ------------------------------------------------------------------ committee
ALTER TABLE society_users DROP CONSTRAINT society_users_role_check;
ALTER TABLE society_users ADD CONSTRAINT society_users_role_check
  CHECK (role IN ('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT','AUDITOR','COMMITTEE','MEMBER'));
ALTER TABLE society_users ADD COLUMN is_committee boolean NOT NULL DEFAULT false,
                          ADD COLUMN committee_order int NOT NULL DEFAULT 100;
UPDATE society_users SET is_committee = true WHERE designation IS NOT NULL AND role <> 'MEMBER';

-- ------------------------------------------------------------------ billing schemes
-- A scheme groups unit types that are billed with their own heads, cycles and notes
-- (e.g. "Residential" = flats, "Commercial" = shops + offices). Heads without a scheme apply to every unit.
CREATE TABLE billing_schemes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  name        text NOT NULL,
  unit_types  text[] NOT NULL DEFAULT '{}',      -- unit_types.code values
  frequency   text NOT NULL DEFAULT 'QUARTERLY' CHECK (frequency IN ('MONTHLY','QUARTERLY')),
  due_days    int NOT NULL DEFAULT 15,
  notes       text,                              -- printed on bills of this scheme (overrides society notes)
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  UNIQUE (society_id, name)
);
ALTER TABLE charge_heads ADD COLUMN scheme_id bigint, ADD FOREIGN KEY (society_id, scheme_id) REFERENCES billing_schemes (society_id, id);
ALTER TABLE billing_cycles
  ADD COLUMN scheme_id         bigint,
  ADD COLUMN auto_generate_on  date,              -- bill scheduler: generate automatically on this date
  ADD COLUMN generate_mode     text NOT NULL DEFAULT 'FINAL' CHECK (generate_mode IN ('FINAL','PROFORMA')),
  ADD COLUMN auto_run_at       timestamptz,
  ADD COLUMN auto_run_result   text,
  ADD FOREIGN KEY (society_id, scheme_id) REFERENCES billing_schemes (society_id, id);
ALTER TABLE billing_cycles DROP CONSTRAINT billing_cycles_status_check;
ALTER TABLE billing_cycles ADD CONSTRAINT billing_cycles_status_check CHECK (status IN ('DRAFT','PROFORMA','GENERATED','CLOSED'));

-- ------------------------------------------------------------------ new calculation types
ALTER TABLE charge_heads DROP CONSTRAINT charge_heads_calc_type_check;
ALTER TABLE charge_heads ADD CONSTRAINT charge_heads_calc_type_check
  CHECK (calc_type IN ('FIXED','PER_SQFT','PERCENT_OF_HEAD','PARKING','INTEREST','MANUAL','PCT_OF_COST','METERED'));
-- PCT_OF_COST: the rate is % per annum of the unit's construction cost; min_rate is the legal minimum
-- (e.g. 0.25% sinking fund, 0.75% repair fund under the MCS model bye-laws). Lower rates are raised to it.
ALTER TABLE charge_heads ADD COLUMN min_rate numeric(12,4);
ALTER TABLE charge_heads ADD COLUMN meter_unit text;              -- METERED: kL, units ...
ALTER TABLE society_settings ADD COLUMN construction_cost_per_sqft numeric(12,2);
ALTER TABLE unit_types ADD COLUMN construction_cost_per_sqft numeric(12,2);
ALTER TABLE properties ADD COLUMN construction_cost numeric(14,2);  -- overrides area x rate for one unit
ALTER TABLE properties ADD COLUMN bhk text;                          -- configuration from the resident upload (BHK1, BHK2 ...)

CREATE TABLE meter_readings (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id        bigint NOT NULL REFERENCES societies(id),
  billing_cycle_id  bigint NOT NULL,
  property_id       bigint NOT NULL,
  charge_head_id    bigint NOT NULL,
  previous_reading  numeric(14,3) NOT NULL DEFAULT 0,
  current_reading   numeric(14,3) NOT NULL,
  reading_date      date NOT NULL DEFAULT current_date,
  created_by        bigint REFERENCES users(id),
  CHECK (current_reading >= previous_reading),
  UNIQUE (society_id, billing_cycle_id, property_id, charge_head_id),
  FOREIGN KEY (society_id, billing_cycle_id) REFERENCES billing_cycles (society_id, id),
  FOREIGN KEY (society_id, property_id)      REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, charge_head_id)   REFERENCES charge_heads (society_id, id)
);

-- ------------------------------------------------------------------ proforma bills (draft, not in the ledger)
CREATE TABLE proforma_bills (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id        bigint NOT NULL REFERENCES societies(id),
  billing_cycle_id  bigint NOT NULL,
  property_id       bigint NOT NULL,
  items             jsonb NOT NULL,
  subtotal          numeric(14,2) NOT NULL,
  gst               numeric(14,2) NOT NULL DEFAULT 0,
  total             numeric(14,2) NOT NULL,
  created_by        bigint REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, billing_cycle_id, property_id),
  FOREIGN KEY (society_id, billing_cycle_id) REFERENCES billing_cycles (society_id, id),
  FOREIGN KEY (society_id, property_id)      REFERENCES properties (society_id, id)
);

-- ------------------------------------------------------------------ bills: e-mail + cancellation
ALTER TABLE bills ADD COLUMN emailed_at timestamptz,
                  ADD COLUMN cancelled_at timestamptz,
                  ADD COLUMN cancelled_by bigint REFERENCES users(id),
                  ADD COLUMN cancel_reason text,
                  ADD COLUMN cancel_entry_id bigint;

-- ------------------------------------------------------------------ adjustments (credit / debit notes)
ALTER TABLE payments DROP CONSTRAINT payments_mode_check;
ALTER TABLE payments ADD CONSTRAINT payments_mode_check CHECK (mode IN ('CASH','UPI','NEFT','CHEQUE','OTHER','ADJUSTMENT'));
CREATE TABLE bill_adjustments (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id   bigint NOT NULL REFERENCES societies(id),
  property_id  bigint NOT NULL,
  bill_id      bigint,
  kind         text NOT NULL CHECK (kind IN ('CREDIT','DEBIT')),   -- CREDIT reduces dues, DEBIT adds a charge
  account_id   bigint NOT NULL,                                     -- income / fund account reversed or charged
  amount       numeric(14,2) NOT NULL CHECK (amount > 0),
  adj_date     date NOT NULL DEFAULT current_date,
  reason       text NOT NULL,
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  payment_id   bigint,          -- CREDIT: the adjustment receipt that settles bills
  debit_bill_id bigint,         -- DEBIT: the ad-hoc bill raised
  created_by   bigint REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_by   bigint REFERENCES users(id),
  decided_at   timestamptz,
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, bill_id)     REFERENCES bills (society_id, id),
  FOREIGN KEY (society_id, account_id)  REFERENCES accounts (society_id, id)
);

-- ------------------------------------------------------------------ deferments
CREATE TABLE bill_deferments (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id       bigint NOT NULL REFERENCES societies(id),
  property_id      bigint NOT NULL,
  from_date        date NOT NULL DEFAULT current_date,
  until_date       date NOT NULL,
  amount           numeric(14,2),            -- dues being deferred (information)
  waive_interest   boolean NOT NULL DEFAULT true,
  skip_reminders   boolean NOT NULL DEFAULT true,
  reason           text NOT NULL,
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ENDED')),
  created_by       bigint REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (until_date >= from_date),
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id)
);

-- ------------------------------------------------------------------ payment reminders
CREATE TABLE payment_reminders (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id    bigint NOT NULL REFERENCES societies(id),
  property_id   bigint NOT NULL,
  amount_due    numeric(14,2) NOT NULL,
  message       text NOT NULL,
  emailed_to    text,
  email_status  text CHECK (email_status IN ('SENT','FAILED','NOT_CONFIGURED','NO_EMAIL')),
  sent_by       bigint REFERENCES users(id),
  sent_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id)
);
CREATE INDEX payment_reminders_idx ON payment_reminders (society_id, property_id, sent_at DESC);

-- ------------------------------------------------------------------ non-member billing
CREATE TABLE non_member_parties (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  name        text NOT NULL,
  phone       text, email text, gstin text, address text,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (society_id, id)
);
CREATE TABLE non_member_items (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id         bigint NOT NULL REFERENCES societies(id),
  name               text NOT NULL,
  rate               numeric(12,2) NOT NULL DEFAULT 0,
  unit_label         text,                       -- per day, per month ...
  income_account_id  bigint NOT NULL,
  gst_rate           numeric(5,2) NOT NULL DEFAULT 0,
  hsn_sac            text,
  is_active          boolean NOT NULL DEFAULT true,
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, income_account_id) REFERENCES accounts (society_id, id)
);
CREATE TABLE non_member_bills (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id        bigint NOT NULL REFERENCES societies(id),
  party_id          bigint NOT NULL,
  bill_no           text NOT NULL,
  bill_date         date NOT NULL,
  due_date          date NOT NULL,
  items             jsonb NOT NULL,
  subtotal          numeric(14,2) NOT NULL,
  cgst              numeric(14,2) NOT NULL DEFAULT 0,
  sgst              numeric(14,2) NOT NULL DEFAULT 0,
  total             numeric(14,2) NOT NULL,
  paid_amount       numeric(14,2) NOT NULL DEFAULT 0,
  status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PARTIAL','PAID','CANCELLED')),
  remarks           text,
  journal_entry_id  bigint,
  created_by        bigint REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  UNIQUE (society_id, bill_no),
  FOREIGN KEY (society_id, party_id) REFERENCES non_member_parties (society_id, id)
);
CREATE TABLE non_member_receipts (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id        bigint NOT NULL REFERENCES societies(id),
  bill_id           bigint NOT NULL,
  receipt_date      date NOT NULL,
  amount            numeric(14,2) NOT NULL CHECK (amount > 0),
  mode              text NOT NULL,
  reference_no      text,
  journal_entry_id  bigint,
  created_by        bigint REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (society_id, bill_id) REFERENCES non_member_bills (society_id, id)
);

INSERT INTO accounts (society_id, code, name, account_type, tally_group, is_system)
SELECT id, '1210', 'Non-member Receivables', 'ASSET', 'Sundry Debtors', true FROM societies
ON CONFLICT (society_id, code) DO NOTHING;

-- ------------------------------------------------------------------ RLS for the new tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_schemes','meter_readings','proforma_bills','bill_adjustments','bill_deferments',
                           'payment_reminders','non_member_parties','non_member_items','non_member_bills','non_member_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id())', t);
  END LOOP;
END $$;

-- ================================================================== functions
CREATE OR REPLACE FUNCTION scheme_for_property(p_society bigint, p_property bigint) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT bs.id FROM billing_schemes bs JOIN properties p ON p.society_id = bs.society_id AND p.id = p_property
  WHERE bs.society_id = p_society AND bs.is_active AND p.property_type = ANY (bs.unit_types)
  ORDER BY bs.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION construction_cost(p_society bigint, p_property bigint) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(p.construction_cost, p.area_sqft * coalesce(ut.construction_cost_per_sqft, s.construction_cost_per_sqft))
  FROM properties p
  JOIN society_settings s ON s.society_id = p.society_id
  LEFT JOIN unit_types ut ON ut.society_id = p.society_id AND ut.code = p.property_type
  WHERE p.society_id = p_society AND p.id = p_property
$$;

DROP FUNCTION IF EXISTS compute_bill_items(bigint, bigint, date, int, date);
CREATE FUNCTION compute_bill_items(p_society bigint, p_property bigint, p_period_start date,
                                   p_months int, p_bill_date date, p_cycle bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  s record; prop record; h record; v record; rate_v numeric; amt numeric; mult numeric; n int;
  items jsonb := '[]'::jsonb; amounts jsonb := '{}'::jsonb; taxable_monthly numeric := 0;
  basis text; arrears numeric; interest numeric; dp int; v_scheme bigint; v_cost numeric; v_units numeric;
BEGIN
  SELECT * INTO s FROM society_settings WHERE society_id = p_society;
  SELECT * INTO prop FROM properties WHERE society_id = p_society AND id = p_property;
  IF prop.id IS NULL THEN RAISE EXCEPTION 'Unit not found'; END IF;
  dp := CASE WHEN s.round_to_rupee THEN 0 ELSE 2 END;
  v_scheme := scheme_for_property(p_society, p_property);

  FOR h IN
    SELECT * FROM charge_heads
    WHERE society_id = p_society AND is_active AND is_recurring AND calc_type NOT IN ('MANUAL','INTEREST')
      AND (scheme_id IS NULL OR scheme_id = v_scheme)
    ORDER BY (calc_type = 'PERCENT_OF_HEAD'), sort_order, id
  LOOP
    CONTINUE WHEN h.occupancy IS NOT NULL AND prop.occupancy IS DISTINCT FROM h.occupancy;
    mult := CASE WHEN h.rate_basis = 'PER_BILL' THEN 1 ELSE p_months END;

    IF h.calc_type = 'PARKING' THEN
      FOR v IN
        SELECT ve.*, row_number() OVER (PARTITION BY ve.vehicle_type ORDER BY ve.created_at, ve.id) AS seq
        FROM vehicles ve
        WHERE ve.society_id = p_society AND ve.property_id = p_property AND ve.is_active AND ve.is_billable
        ORDER BY ve.vehicle_type, seq
      LOOP
        SELECT ps.rate INTO rate_v FROM parking_slabs ps
        WHERE ps.society_id = p_society AND ps.charge_head_id = h.id AND ps.vehicle_type = v.vehicle_type AND ps.slot_no <= v.seq
        ORDER BY ps.slot_no DESC LIMIT 1;
        CONTINUE WHEN rate_v IS NULL OR rate_v = 0;
        amt := round(rate_v * mult, dp);
        items := items || jsonb_build_object(
          'charge_head_id', h.id, 'income_account_id', h.income_account_id,
          'description', h.name || ' – ' || CASE v.vehicle_type WHEN 'CAR' THEN 'Car' WHEN 'TWO_WHEELER' THEN '2-wheeler' ELSE 'Vehicle' END
                         || ' #' || v.seq || ' (' || v.reg_no || ')',
          'quantity', mult, 'rate', rate_v, 'amount', amt, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code),
          '_gst', h.gst_applicable, '_always', h.gst_always, '_gst_rate', h.gst_rate,
          'basis', CASE WHEN mult > 1 THEN '₹' || trim_scale(rate_v) || ' × ' || mult || ' months' ELSE 'Per bill' END);
        IF h.gst_applicable AND NOT h.gst_always THEN taxable_monthly := taxable_monthly + amt / p_months; END IF;
        amounts := jsonb_set(amounts, ARRAY[h.id::text], to_jsonb(coalesce((amounts->>h.id::text)::numeric, 0) + amt));
      END LOOP;
      CONTINUE;
    END IF;

    -- Rate resolution (most specific wins): this unit > its unit type > all units.
    rate_v := NULL;
    SELECT cr.rate INTO rate_v FROM charge_rates cr
    WHERE cr.society_id = p_society AND cr.charge_head_id = h.id
      AND cr.effective_from <= p_period_start AND (cr.effective_to IS NULL OR cr.effective_to >= p_period_start)
      AND (cr.property_id = prop.id
           OR (cr.property_id IS NULL AND cr.property_type = prop.property_type)
           OR (cr.property_id IS NULL AND cr.property_type IS NULL))
    ORDER BY (cr.property_id IS NOT NULL) DESC, (cr.property_type IS NOT NULL) DESC, cr.effective_from DESC
    LIMIT 1;
    IF h.calc_type = 'PCT_OF_COST' THEN
      rate_v := greatest(coalesce(rate_v, h.min_rate), coalesce(h.min_rate, 0));
    END IF;
    CONTINUE WHEN rate_v IS NULL;

    IF h.calc_type = 'PER_SQFT' THEN
      amt := round(rate_v * prop.area_sqft * mult, dp);
      basis := trim_scale(prop.area_sqft) || ' sq ft × ₹' || trim_scale(rate_v) || CASE WHEN mult > 1 THEN ' × ' || mult || ' months' ELSE '' END;
    ELSIF h.calc_type = 'PERCENT_OF_HEAD' THEN
      amt := round(coalesce((amounts->>h.base_head_id::text)::numeric, 0) * rate_v / 100, dp);
      basis := trim_scale(rate_v) || '% of ' || coalesce((SELECT name FROM charge_heads WHERE society_id = p_society AND id = h.base_head_id), 'base charge');
    ELSIF h.calc_type = 'PCT_OF_COST' THEN
      v_cost := construction_cost(p_society, p_property);
      CONTINUE WHEN v_cost IS NULL OR v_cost <= 0;
      amt := round(v_cost * rate_v / 100 * p_months / 12, dp);
      basis := trim_scale(rate_v) || '% p.a. of ₹' || to_char(v_cost, 'FM99,99,99,999') || ' construction cost'
               || CASE WHEN p_months <> 12 THEN ' × ' || p_months || '/12' ELSE '' END;
    ELSIF h.calc_type = 'METERED' THEN
      SELECT mr.current_reading - mr.previous_reading INTO v_units FROM meter_readings mr
      WHERE mr.society_id = p_society AND mr.billing_cycle_id = p_cycle AND mr.property_id = p_property AND mr.charge_head_id = h.id;
      CONTINUE WHEN v_units IS NULL OR v_units <= 0;
      amt := round(v_units * rate_v, dp);
      basis := trim_scale(v_units) || ' ' || coalesce(h.meter_unit, 'units') || ' × ₹' || trim_scale(rate_v);
    ELSE
      amt := round(rate_v * mult, dp);
      basis := CASE WHEN mult > 1 THEN '₹' || trim_scale(rate_v) || ' × ' || mult || ' months' ELSE 'Fixed' END;
    END IF;
    CONTINUE WHEN amt <= 0;

    amounts := jsonb_set(amounts, ARRAY[h.id::text], to_jsonb(amt));
    IF h.gst_applicable AND NOT h.gst_always THEN taxable_monthly := taxable_monthly + amt / p_months; END IF;
    items := items || jsonb_build_object(
      'charge_head_id', h.id, 'income_account_id', h.income_account_id, 'description', h.name,
      'quantity', CASE WHEN h.calc_type = 'PER_SQFT' THEN prop.area_sqft WHEN h.calc_type = 'METERED' THEN v_units ELSE mult END,
      'rate', rate_v, 'amount', amt, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code), 'basis', basis,
      '_gst', h.gst_applicable, '_always', h.gst_always, '_gst_rate', h.gst_rate);
  END LOOP;

  -- Interest on arrears (not charged while an approved deferment waives it).
  SELECT * INTO h FROM charge_heads WHERE society_id = p_society AND calc_type = 'INTEREST' AND is_active
    AND (scheme_id IS NULL OR scheme_id = v_scheme) LIMIT 1;
  IF h.id IS NOT NULL AND s.interest_rate_pct > 0 AND NOT EXISTS (
       SELECT 1 FROM bill_deferments d WHERE d.society_id = p_society AND d.property_id = p_property AND d.status = 'ACTIVE'
         AND d.waive_interest AND p_bill_date BETWEEN d.from_date AND d.until_date) THEN
    SELECT coalesce(sum(b.total - b.paid_amount), 0) INTO arrears FROM bills b
    WHERE b.society_id = p_society AND b.property_id = p_property AND b.status IN ('OPEN','PARTIAL')
      AND b.due_date + s.grace_days < p_bill_date;
    interest := round(arrears * s.interest_rate_pct / 100 * p_months / 12, 0);
    IF interest > 0 THEN
      items := items || jsonb_build_object(
        'charge_head_id', h.id, 'income_account_id', h.income_account_id, 'description', h.name,
        'quantity', 1, 'rate', interest, 'amount', interest, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code),
        'basis', trim_scale(s.interest_rate_pct) || '% p.a. on ₹' || trim_scale(arrears) || ' overdue',
        '_gst', h.gst_applicable, '_always', true, '_gst_rate', coalesce(h.gst_rate, s.interest_gst_rate));
    END IF;
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg((e - '_gst' - '_always' - '_gst_rate') || jsonb_build_object('gst_rate',
             CASE WHEN s.gst_registered AND (e->>'_gst')::boolean
                       AND ((e->>'_always')::boolean OR taxable_monthly > s.gst_monthly_threshold)
                  THEN (e->>'_gst_rate')::numeric ELSE 0 END) ORDER BY ord)
    FROM jsonb_array_elements(items) WITH ORDINALITY AS t(e, ord)), '[]'::jsonb);
END $$;

-- Units covered by a cycle: all active units, or only those of the cycle's scheme.
CREATE OR REPLACE FUNCTION cycle_units(p_society bigint, p_cycle bigint) RETURNS TABLE (property_id bigint)
LANGUAGE sql STABLE AS $$
  SELECT p.id FROM properties p JOIN billing_cycles c ON c.society_id = p.society_id AND c.id = p_cycle
  LEFT JOIN billing_schemes bs ON bs.society_id = c.society_id AND bs.id = c.scheme_id
  WHERE p.society_id = p_society AND p.status = 'ACTIVE' AND (c.scheme_id IS NULL OR p.property_type = ANY (bs.unit_types))
  ORDER BY p.wing NULLS FIRST, p.unit_no
$$;

CREATE OR REPLACE FUNCTION generate_cycle_bills(p_society bigint, p_cycle bigint, p_user bigint)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE c record; prop record; v_items jsonb; v_months int; v_count int := 0;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO c FROM billing_cycles WHERE society_id = p_society AND id = p_cycle FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Billing cycle not found'; END IF;
  IF c.status = 'CLOSED' THEN RAISE EXCEPTION 'Billing cycle is closed'; END IF;
  v_months := CASE c.frequency WHEN 'QUARTERLY' THEN 3 ELSE 1 END;

  FOR prop IN
    SELECT u.property_id AS id FROM cycle_units(p_society, p_cycle) u
    WHERE NOT EXISTS (SELECT 1 FROM bills b WHERE b.society_id = p_society AND b.billing_cycle_id = p_cycle
                      AND b.property_id = u.property_id AND b.status <> 'CANCELLED')
  LOOP
    v_items := compute_bill_items(p_society, prop.id, c.period_start, v_months, c.bill_date, p_cycle);
    IF jsonb_array_length(v_items) > 0 THEN
      PERFORM create_bill(p_society, p_cycle, prop.id, 'REGULAR', c.bill_date, c.due_date, v_items, p_user, c.name);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  DELETE FROM proforma_bills WHERE society_id = p_society AND billing_cycle_id = p_cycle;
  UPDATE billing_cycles SET status = 'GENERATED' WHERE society_id = p_society AND id = p_cycle;
  RETURN v_count;
END $$;

-- Proforma: compute every unit's bill without touching the ledger, for checking before posting.
CREATE OR REPLACE FUNCTION generate_proforma_bills(p_society bigint, p_cycle bigint, p_user bigint)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE c record; prop record; v_items jsonb; v_months int; v_count int := 0; v_sub numeric; v_gst numeric;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO c FROM billing_cycles WHERE society_id = p_society AND id = p_cycle FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Billing cycle not found'; END IF;
  IF c.status IN ('GENERATED','CLOSED') THEN RAISE EXCEPTION 'Bills for this cycle are already posted'; END IF;
  v_months := CASE c.frequency WHEN 'QUARTERLY' THEN 3 ELSE 1 END;
  DELETE FROM proforma_bills WHERE society_id = p_society AND billing_cycle_id = p_cycle;
  FOR prop IN SELECT property_id AS id FROM cycle_units(p_society, p_cycle) LOOP
    v_items := compute_bill_items(p_society, prop.id, c.period_start, v_months, c.bill_date, p_cycle);
    CONTINUE WHEN jsonb_array_length(v_items) = 0;
    SELECT coalesce(sum((e->>'amount')::numeric), 0),
           coalesce(sum(2 * bill_gst_half(p_society, (e->>'amount')::numeric, coalesce((e->>'gst_rate')::numeric, 0))), 0)
      INTO v_sub, v_gst FROM jsonb_array_elements(v_items) e;
    CONTINUE WHEN v_sub <= 0;
    INSERT INTO proforma_bills (society_id, billing_cycle_id, property_id, items, subtotal, gst, total, created_by)
    VALUES (p_society, p_cycle, prop.id, v_items, v_sub, v_gst, v_sub + v_gst, p_user);
    v_count := v_count + 1;
  END LOOP;
  UPDATE billing_cycles SET status = 'PROFORMA' WHERE society_id = p_society AND id = p_cycle;
  RETURN v_count;
END $$;

-- Post: turns the reviewed proforma bills into real bills (numbered and posted to the ledger).
CREATE OR REPLACE FUNCTION post_proforma_bills(p_society bigint, p_cycle bigint, p_user bigint)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE c record; pf record; v_count int := 0;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO c FROM billing_cycles WHERE society_id = p_society AND id = p_cycle FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Billing cycle not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM proforma_bills WHERE society_id = p_society AND billing_cycle_id = p_cycle) THEN
    RAISE EXCEPTION 'No proforma bills to post for this cycle';
  END IF;
  FOR pf IN
    SELECT pb.* FROM proforma_bills pb JOIN properties p ON p.society_id = pb.society_id AND p.id = pb.property_id
    WHERE pb.society_id = p_society AND pb.billing_cycle_id = p_cycle
      AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.society_id = p_society AND b.billing_cycle_id = p_cycle
                      AND b.property_id = pb.property_id AND b.status <> 'CANCELLED')
    ORDER BY p.wing NULLS FIRST, p.unit_no
  LOOP
    PERFORM create_bill(p_society, p_cycle, pf.property_id, 'REGULAR', c.bill_date, c.due_date, pf.items, p_user, c.name);
    v_count := v_count + 1;
  END LOOP;
  DELETE FROM proforma_bills WHERE society_id = p_society AND billing_cycle_id = p_cycle;
  UPDATE billing_cycles SET status = 'GENERATED' WHERE society_id = p_society AND id = p_cycle;
  RETURN v_count;
END $$;

-- Cancel: reverses the bill's journal, releases any payments applied to it and re-applies them to other dues.
CREATE OR REPLACE FUNCTION cancel_bill(p_society bigint, p_bill bigint, p_user bigint, p_reason text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b record; v_lines jsonb; v_entry bigint; a record;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO b FROM bills WHERE society_id = p_society AND id = p_bill FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Bill not found'; END IF;
  IF b.status = 'CANCELLED' THEN RAISE EXCEPTION 'Bill is already cancelled'; END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN RAISE EXCEPTION 'Give a reason for cancelling'; END IF;

  FOR a IN SELECT * FROM payment_allocations WHERE society_id = p_society AND bill_id = p_bill LOOP
    UPDATE payments SET allocated_amount = allocated_amount - a.amount WHERE society_id = p_society AND id = a.payment_id;
  END LOOP;
  DELETE FROM payment_allocations WHERE society_id = p_society AND bill_id = p_bill;

  SELECT jsonb_agg(jsonb_build_object('account_id', jl.account_id, 'property_id', jl.property_id,
                                      'debit', jl.credit, 'credit', jl.debit, 'narration', 'Reversal'))
    INTO v_lines FROM journal_lines jl WHERE jl.society_id = p_society AND jl.entry_id = b.journal_entry_id;
  IF v_lines IS NOT NULL THEN
    v_entry := post_journal(p_society, greatest(b.bill_date, current_date), 'BILL', 'Cancellation of bill ' || b.bill_no,
                            'BILL_CANCEL', p_bill, p_user, v_lines);
  END IF;
  UPDATE bills SET status = 'CANCELLED', paid_amount = 0, cancelled_at = now(), cancelled_by = p_user,
                   cancel_reason = p_reason, cancel_entry_id = v_entry
  WHERE society_id = p_society AND id = p_bill;
  PERFORM allocate_open(p_society, b.property_id);
END $$;

-- Approve an adjustment. CREDIT: Dr the chosen account, Cr the unit (settles dues like a receipt).
-- DEBIT: raises an ad-hoc bill on the chosen account.
CREATE OR REPLACE FUNCTION approve_adjustment(p_society bigint, p_adj bigint, p_user bigint)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE a record; v_fy bigint; v_label text; v_pay bigint; v_entry bigint; v_debtor bigint; v_bill bigint;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO a FROM bill_adjustments WHERE society_id = p_society AND id = p_adj FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Adjustment not found'; END IF;
  IF a.status <> 'PENDING' THEN RAISE EXCEPTION 'Adjustment already decided'; END IF;
  IF a.kind = 'CREDIT' THEN
    v_fy := fy_for(p_society, a.adj_date);
    SELECT label INTO v_label FROM financial_years WHERE society_id = p_society AND id = v_fy;
    SELECT id INTO v_debtor FROM accounts WHERE society_id = p_society AND property_id = a.property_id;
    INSERT INTO payments (society_id, property_id, receipt_no, payment_date, amount, mode, reference_no, remarks, created_by, status)
    VALUES (p_society, a.property_id, 'CN/' || v_label || '/' || lpad(next_number(p_society, 'CREDIT_NOTE', v_fy)::text, 4, '0'),
            a.adj_date, a.amount, 'ADJUSTMENT', NULL, 'Credit note: ' || a.reason, p_user, 'VERIFIED')
    RETURNING id INTO v_pay;
    v_entry := post_journal(p_society, a.adj_date, 'JOURNAL', 'Credit note: ' || a.reason, 'ADJUSTMENT', a.id, p_user,
      jsonb_build_array(jsonb_build_object('account_id', a.account_id, 'debit', a.amount),
                        jsonb_build_object('account_id', v_debtor, 'property_id', a.property_id, 'credit', a.amount)));
    UPDATE payments SET journal_entry_id = v_entry WHERE society_id = p_society AND id = v_pay;
    PERFORM allocate_open(p_society, a.property_id);
    UPDATE bill_adjustments SET status = 'APPROVED', payment_id = v_pay, decided_by = p_user, decided_at = now()
    WHERE society_id = p_society AND id = p_adj;
  ELSE
    v_bill := create_bill(p_society, NULL, a.property_id, 'ADHOC', a.adj_date, a.adj_date + 15,
      jsonb_build_array(jsonb_build_object('income_account_id', a.account_id, 'description', 'Debit note: ' || a.reason,
                                           'quantity', 1, 'rate', a.amount, 'amount', a.amount, 'gst_rate', 0)),
      p_user, 'Debit note');
    UPDATE bill_adjustments SET status = 'APPROVED', debit_bill_id = v_bill, decided_by = p_user, decided_at = now()
    WHERE society_id = p_society AND id = p_adj;
  END IF;
END $$;

-- Non-member invoice: Dr Non-member Receivables, Cr income (+ GST).
CREATE OR REPLACE FUNCTION create_non_member_bill(p_society bigint, p_party bigint, p_date date, p_due date,
                                                  p_items jsonb, p_user bigint, p_remarks text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_label text; v_bill bigint; v_sub numeric; v_cgst numeric; v_sgst numeric; v_entry bigint; v_lines jsonb; v_items jsonb;
BEGIN
  PERFORM assert_society(p_society);
  INSERT INTO accounts (society_id, code, name, account_type, tally_group, is_system)
  VALUES (p_society, '1210', 'Non-member Receivables', 'ASSET', 'Sundry Debtors', true) ON CONFLICT (society_id, code) DO NOTHING;
  SELECT jsonb_agg(e || jsonb_build_object('cgst', bill_gst_half(p_society, (e->>'amount')::numeric, coalesce((e->>'gst_rate')::numeric, 0)),
                                           'sgst', bill_gst_half(p_society, (e->>'amount')::numeric, coalesce((e->>'gst_rate')::numeric, 0))))
    INTO v_items FROM jsonb_array_elements(p_items) e WHERE (e->>'amount')::numeric > 0;
  IF v_items IS NULL THEN RAISE EXCEPTION 'Add at least one item'; END IF;
  SELECT sum((e->>'amount')::numeric), sum((e->>'cgst')::numeric), sum((e->>'sgst')::numeric) INTO v_sub, v_cgst, v_sgst
    FROM jsonb_array_elements(v_items) e;
  v_fy := fy_for(p_society, p_date);
  SELECT label INTO v_label FROM financial_years WHERE society_id = p_society AND id = v_fy;
  INSERT INTO non_member_bills (society_id, party_id, bill_no, bill_date, due_date, items, subtotal, cgst, sgst, total, remarks, created_by)
  VALUES (p_society, p_party, 'NM/' || v_label || '/' || lpad(next_number(p_society, 'NM_BILL', v_fy)::text, 4, '0'),
          p_date, p_due, v_items, v_sub, v_cgst, v_sgst, v_sub + v_cgst + v_sgst, p_remarks, p_user)
  RETURNING id INTO v_bill;
  SELECT jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society, '1210'), 'debit', v_sub + v_cgst + v_sgst))
         || (SELECT jsonb_agg(jsonb_build_object('account_id', acc, 'credit', s))
               FROM (SELECT (e->>'income_account_id')::bigint acc, sum((e->>'amount')::numeric) s FROM jsonb_array_elements(v_items) e GROUP BY 1) g)
         || CASE WHEN v_cgst > 0 THEN jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society,'2100'), 'credit', v_cgst)) ELSE '[]'::jsonb END
         || CASE WHEN v_sgst > 0 THEN jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society,'2110'), 'credit', v_sgst)) ELSE '[]'::jsonb END
    INTO v_lines;
  v_entry := post_journal(p_society, p_date, 'BILL', 'Non-member bill', 'NM_BILL', v_bill, p_user, v_lines);
  UPDATE non_member_bills SET journal_entry_id = v_entry WHERE society_id = p_society AND id = v_bill;
  RETURN v_bill;
END $$;

CREATE OR REPLACE FUNCTION record_non_member_receipt(p_society bigint, p_bill bigint, p_date date, p_amount numeric,
                                                     p_mode text, p_reference text, p_bank_account bigint, p_user bigint)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE b record; v_id bigint; v_entry bigint;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO b FROM non_member_bills WHERE society_id = p_society AND id = p_bill FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Bill not found'; END IF;
  IF b.status = 'CANCELLED' THEN RAISE EXCEPTION 'Bill is cancelled'; END IF;
  IF p_amount <= 0 OR p_amount > b.total - b.paid_amount THEN RAISE EXCEPTION 'Amount must be between 1 and the balance (%)', b.total - b.paid_amount; END IF;
  INSERT INTO non_member_receipts (society_id, bill_id, receipt_date, amount, mode, reference_no, created_by)
  VALUES (p_society, p_bill, p_date, p_amount, p_mode, nullif(p_reference, ''), p_user) RETURNING id INTO v_id;
  v_entry := post_journal(p_society, p_date, 'RECEIPT', 'Receipt against ' || b.bill_no, 'NM_RECEIPT', v_id, p_user,
    jsonb_build_array(jsonb_build_object('account_id', cash_or_bank_account(p_society, p_mode, p_bank_account), 'debit', p_amount),
                      jsonb_build_object('account_id', account_by_code(p_society, '1210'), 'credit', p_amount)));
  UPDATE non_member_receipts SET journal_entry_id = v_entry WHERE society_id = p_society AND id = v_id;
  UPDATE non_member_bills SET paid_amount = paid_amount + p_amount,
         status = CASE WHEN paid_amount + p_amount >= total THEN 'PAID' ELSE 'PARTIAL' END
  WHERE society_id = p_society AND id = p_bill;
  RETURN v_id;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO society_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO society_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
