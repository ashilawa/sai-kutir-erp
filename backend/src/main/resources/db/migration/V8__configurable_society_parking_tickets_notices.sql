-- V8: configurable societies (unit types, wings, branding), flexible charge heads (percent-of-head,
-- per-vehicle parking slabs, occupancy filters, per-bill rates, interest on arrears), vehicles,
-- help-desk tickets and notices with optional email.

-- ------------------------------------------------------------------ society profile & branding
ALTER TABLE societies ADD COLUMN society_type text NOT NULL DEFAULT 'Residential',
                      ADD COLUMN brand_color  text NOT NULL DEFAULT '#3949ab';

ALTER TABLE society_settings
  ADD COLUMN pan                text,
  ADD COLUMN sac_code           text DEFAULT '999599',
  ADD COLUMN billing_frequency  text NOT NULL DEFAULT 'QUARTERLY' CHECK (billing_frequency IN ('MONTHLY','QUARTERLY')),
  ADD COLUMN interest_gst_rate  numeric(5,2) NOT NULL DEFAULT 18,
  ADD COLUMN bill_notes         text,
  ADD COLUMN email_notices      boolean NOT NULL DEFAULT false;

-- ------------------------------------------------------------------ unit types (replaces the fixed list)
CREATE TABLE unit_types (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  code        text NOT NULL,
  name        text NOT NULL,
  category    text NOT NULL DEFAULT 'RESIDENTIAL' CHECK (category IN ('RESIDENTIAL','COMMERCIAL','OTHER')),
  sort_order  int NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (society_id, id),
  UNIQUE (society_id, code),
  CHECK (code ~ '^[A-Z0-9_]+$')
);

INSERT INTO unit_types (society_id, code, name, category, sort_order)
SELECT s.id, v.code, v.name, v.cat, v.ord FROM societies s
CROSS JOIN (VALUES ('FLAT','Flat','RESIDENTIAL',1), ('SHOP','Shop','COMMERCIAL',2),
                   ('OFFICE','Office','COMMERCIAL',3), ('HALL','Hall','OTHER',4)) AS v(code, name, cat, ord);

ALTER TABLE properties   DROP CONSTRAINT properties_property_type_check;
ALTER TABLE charge_rates DROP CONSTRAINT charge_rates_property_type_check;
ALTER TABLE properties   ADD FOREIGN KEY (society_id, property_type) REFERENCES unit_types (society_id, code) ON UPDATE CASCADE;
ALTER TABLE charge_rates ADD FOREIGN KEY (society_id, property_type) REFERENCES unit_types (society_id, code) ON UPDATE CASCADE;

-- ------------------------------------------------------------------ wings / buildings
CREATE TABLE wings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  name        text NOT NULL,
  description text,
  sort_order  int NOT NULL DEFAULT 0,
  UNIQUE (society_id, id),
  UNIQUE (society_id, name)
);
INSERT INTO wings (society_id, name)
SELECT DISTINCT society_id, wing FROM properties WHERE wing IS NOT NULL;

-- ------------------------------------------------------------------ charge head rules
ALTER TABLE charge_heads DROP CONSTRAINT charge_heads_calc_type_check;
ALTER TABLE charge_heads
  ADD CONSTRAINT charge_heads_calc_type_check
      CHECK (calc_type IN ('FIXED','PER_SQFT','PERCENT_OF_HEAD','PARKING','INTEREST','MANUAL')),
  -- PER_MONTH: rate x months in the cycle. PER_BILL: the rate is charged once per bill.
  ADD COLUMN rate_basis    text NOT NULL DEFAULT 'PER_MONTH' CHECK (rate_basis IN ('PER_MONTH','PER_BILL')),
  ADD COLUMN base_head_id  bigint,                        -- PERCENT_OF_HEAD: percentage of this head
  ADD COLUMN occupancy     text CHECK (occupancy IN ('OWNER_OCCUPIED','TENANTED','VACANT')),  -- only units with this occupancy
  ADD COLUMN gst_always    boolean NOT NULL DEFAULT false, -- true: GST regardless of the monthly exemption limit
  ADD COLUMN description   text,
  ADD FOREIGN KEY (society_id, base_head_id) REFERENCES charge_heads (society_id, id);

-- Per-vehicle parking slabs: 1st, 2nd, 3rd (and above) vehicle of a type can cost differently.
CREATE TABLE parking_slabs (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id      bigint NOT NULL REFERENCES societies(id),
  charge_head_id  bigint NOT NULL,
  vehicle_type    text NOT NULL CHECK (vehicle_type IN ('CAR','TWO_WHEELER','OTHER')),
  slot_no         int  NOT NULL CHECK (slot_no BETWEEN 1 AND 10),   -- highest slot applies to further vehicles
  rate            numeric(12,2) NOT NULL CHECK (rate >= 0),
  UNIQUE (society_id, charge_head_id, vehicle_type, slot_no),
  FOREIGN KEY (society_id, charge_head_id) REFERENCES charge_heads (society_id, id) ON DELETE CASCADE
);

CREATE TABLE vehicles (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id    bigint NOT NULL REFERENCES societies(id),
  property_id   bigint NOT NULL,
  vehicle_type  text NOT NULL CHECK (vehicle_type IN ('CAR','TWO_WHEELER','OTHER')),
  reg_no        text NOT NULL,
  make_model    text,
  parking_slot  text,
  is_billable   boolean NOT NULL DEFAULT true,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id)
);
CREATE UNIQUE INDEX vehicles_reg_uq ON vehicles (society_id, upper(replace(reg_no, ' ', ''))) WHERE is_active;
CREATE INDEX vehicles_property_idx ON vehicles (society_id, property_id);

-- ------------------------------------------------------------------ help desk
CREATE TABLE tickets (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id    bigint NOT NULL REFERENCES societies(id),
  ticket_no     text NOT NULL,
  property_id   bigint,
  category      text NOT NULL,
  subject       text NOT NULL,
  description   text NOT NULL,
  priority      text NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW','MEDIUM','HIGH','URGENT')),
  status        text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','ON_HOLD','RESOLVED','CLOSED','REJECTED')),
  is_common_area boolean NOT NULL DEFAULT false,
  raised_by     bigint NOT NULL REFERENCES users(id),
  assigned_to   text,
  resolved_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id),
  UNIQUE (society_id, ticket_no),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id)
);
CREATE INDEX tickets_status_idx ON tickets (society_id, status, created_at DESC);

CREATE TABLE ticket_comments (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id   bigint NOT NULL REFERENCES societies(id),
  ticket_id    bigint NOT NULL,
  user_id      bigint NOT NULL REFERENCES users(id),
  body         text NOT NULL,
  is_internal  boolean NOT NULL DEFAULT false,   -- committee-only note, hidden from members
  status_change text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (society_id, ticket_id) REFERENCES tickets (society_id, id)
);
CREATE INDEX ticket_comments_ticket_idx ON ticket_comments (society_id, ticket_id);

-- ------------------------------------------------------------------ notices
CREATE TABLE notices (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id     bigint NOT NULL REFERENCES societies(id),
  title          text NOT NULL,
  body           text NOT NULL,
  category       text NOT NULL DEFAULT 'GENERAL',
  audience       text NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL','WING','UNIT_TYPE')),
  audience_value text,
  is_pinned      boolean NOT NULL DEFAULT false,
  status         text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
  published_at   timestamptz,
  expires_on     date,
  send_email     boolean NOT NULL DEFAULT false,
  email_status   text CHECK (email_status IN ('QUEUED','SENT','PARTIAL','FAILED','NOT_CONFIGURED')),
  email_summary  text,
  created_by     bigint REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id)
);
CREATE INDEX notices_status_idx ON notices (society_id, status, published_at DESC);

-- ------------------------------------------------------------------ row-level security for the new tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['unit_types','wings','parking_slabs','vehicles','tickets','ticket_comments','notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id())', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------------ new societies get unit types + interest head
CREATE OR REPLACE FUNCTION seed_society_extras(p_society bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_prev text := current_setting('app.current_society_id', true);
BEGIN
  PERFORM set_config('app.current_society_id', p_society::text, true);
  INSERT INTO unit_types (society_id, code, name, category, sort_order)
  SELECT p_society, v.code, v.name, v.cat, v.ord
  FROM (VALUES ('FLAT','Flat','RESIDENTIAL',1), ('SHOP','Shop','COMMERCIAL',2),
               ('OFFICE','Office','COMMERCIAL',3), ('HALL','Hall','OTHER',4)) AS v(code, name, cat, ord)
  ON CONFLICT (society_id, code) DO NOTHING;
  INSERT INTO charge_heads (society_id, code, name, calc_type, income_account_id, gst_applicable, gst_rate, gst_always,
                            hsn_sac, sort_order, description)
  SELECT p_society, 'INTEREST', 'Interest on Arrears', 'INTEREST', a.id, true, 18, true, '999599', 900,
         'Calculated automatically from overdue dues and the interest rate in Settings'
  FROM accounts a WHERE a.society_id = p_society AND a.code = '4300'
  ON CONFLICT (society_id, code) DO NOTHING;
  PERFORM set_config('app.current_society_id', coalesce(v_prev, ''), true);
END $$;

-- Existing societies: add the interest head.
DO $$
DECLARE s record;
BEGIN
  FOR s IN SELECT id FROM societies LOOP PERFORM seed_society_extras(s.id); END LOOP;
END $$;

-- ------------------------------------------------------------------ billing engine v2
-- Works out every line of one unit's bill without saving anything (used for preview and generation).
-- Returns a jsonb array of items accepted by create_bill.
CREATE OR REPLACE FUNCTION compute_bill_items(p_society bigint, p_property bigint, p_period_start date,
                                              p_months int, p_bill_date date)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  s record; prop record; h record; v record; rate_v numeric; amt numeric; mult numeric; n int;
  items jsonb := '[]'::jsonb; amounts jsonb := '{}'::jsonb; taxable_monthly numeric := 0;
  basis text; arrears numeric; interest numeric;
BEGIN
  SELECT * INTO s FROM society_settings WHERE society_id = p_society;
  SELECT * INTO prop FROM properties WHERE society_id = p_society AND id = p_property;
  IF prop.id IS NULL THEN RAISE EXCEPTION 'Unit not found'; END IF;

  FOR h IN
    SELECT * FROM charge_heads
    WHERE society_id = p_society AND is_active AND is_recurring AND calc_type NOT IN ('MANUAL','INTEREST')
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
        amt := round(rate_v * mult, 2);
        items := items || jsonb_build_object(
          'charge_head_id', h.id, 'income_account_id', h.income_account_id,
          'description', h.name || ' – ' || CASE v.vehicle_type WHEN 'CAR' THEN 'Car' WHEN 'TWO_WHEELER' THEN '2-wheeler' ELSE 'Vehicle' END
                         || ' #' || v.seq || ' (' || v.reg_no || ')',
          'quantity', mult, 'rate', rate_v, 'amount', amt, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code),
          '_gst', h.gst_applicable, '_always', h.gst_always, '_gst_rate', h.gst_rate,
          'basis', CASE WHEN mult > 1 THEN '₹' || rate_v || ' × ' || mult || ' months' ELSE 'Per bill' END);
        IF h.gst_applicable AND NOT h.gst_always THEN taxable_monthly := taxable_monthly + amt / p_months; END IF;
        amounts := jsonb_set(amounts, ARRAY[h.id::text], to_jsonb(coalesce((amounts->>h.id::text)::numeric, 0) + amt));
      END LOOP;
      CONTINUE;
    END IF;

    -- Rate resolution (most specific wins): this unit > its unit type > all units.
    SELECT cr.rate INTO rate_v FROM charge_rates cr
    WHERE cr.society_id = p_society AND cr.charge_head_id = h.id
      AND cr.effective_from <= p_period_start AND (cr.effective_to IS NULL OR cr.effective_to >= p_period_start)
      AND (cr.property_id = prop.id
           OR (cr.property_id IS NULL AND cr.property_type = prop.property_type)
           OR (cr.property_id IS NULL AND cr.property_type IS NULL))
    ORDER BY (cr.property_id IS NOT NULL) DESC, (cr.property_type IS NOT NULL) DESC, cr.effective_from DESC
    LIMIT 1;
    CONTINUE WHEN rate_v IS NULL;

    IF h.calc_type = 'PER_SQFT' THEN
      amt := round(rate_v * prop.area_sqft * mult, 2);
      basis := prop.area_sqft || ' sq ft × ₹' || rate_v || CASE WHEN mult > 1 THEN ' × ' || mult || ' months' ELSE '' END;
    ELSIF h.calc_type = 'PERCENT_OF_HEAD' THEN
      amt := round(coalesce((amounts->>h.base_head_id::text)::numeric, 0) * rate_v / 100, 2);
      basis := rate_v || '% of ' || coalesce((SELECT name FROM charge_heads WHERE society_id = p_society AND id = h.base_head_id), 'base charge');
    ELSE
      amt := round(rate_v * mult, 2);
      basis := CASE WHEN mult > 1 THEN '₹' || rate_v || ' × ' || mult || ' months' ELSE 'Fixed' END;
    END IF;
    CONTINUE WHEN amt <= 0;

    amounts := jsonb_set(amounts, ARRAY[h.id::text], to_jsonb(amt));
    IF h.gst_applicable AND NOT h.gst_always THEN taxable_monthly := taxable_monthly + amt / p_months; END IF;
    items := items || jsonb_build_object(
      'charge_head_id', h.id, 'income_account_id', h.income_account_id, 'description', h.name,
      'quantity', CASE WHEN h.calc_type = 'PER_SQFT' THEN prop.area_sqft ELSE mult END,
      'rate', rate_v, 'amount', amt, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code), 'basis', basis,
      '_gst', h.gst_applicable, '_always', h.gst_always, '_gst_rate', h.gst_rate);
  END LOOP;

  -- Interest on arrears: simple interest on dues that were already overdue on the bill date.
  SELECT * INTO h FROM charge_heads WHERE society_id = p_society AND calc_type = 'INTEREST' AND is_active LIMIT 1;
  IF h.id IS NOT NULL AND s.interest_rate_pct > 0 THEN
    SELECT coalesce(sum(b.total - b.paid_amount), 0) INTO arrears FROM bills b
    WHERE b.society_id = p_society AND b.property_id = p_property AND b.status IN ('OPEN','PARTIAL')
      AND b.due_date + s.grace_days < p_bill_date;
    interest := round(arrears * s.interest_rate_pct / 100 * p_months / 12, 0);
    IF interest > 0 THEN
      items := items || jsonb_build_object(
        'charge_head_id', h.id, 'income_account_id', h.income_account_id, 'description', h.name,
        'quantity', 1, 'rate', interest, 'amount', interest, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code),
        'basis', s.interest_rate_pct || '% p.a. on ₹' || arrears || ' overdue',
        '_gst', h.gst_applicable, '_always', true, '_gst_rate', coalesce(h.gst_rate, s.interest_gst_rate));
    END IF;
  END IF;

  -- GST: only for GST-registered societies. "Always" heads (member-specific charges such as
  -- non-occupancy, parking, interest) are taxed every time; other GST heads only when the unit's
  -- monthly contribution for them exceeds the exemption limit (default ₹7,500). Confirm with your CA.
  RETURN coalesce((
    SELECT jsonb_agg((e - '_gst' - '_always' - '_gst_rate') || jsonb_build_object('gst_rate',
             CASE WHEN s.gst_registered AND (e->>'_gst')::boolean
                       AND ((e->>'_always')::boolean OR taxable_monthly > s.gst_monthly_threshold)
                  THEN (e->>'_gst_rate')::numeric ELSE 0 END) ORDER BY ord)
    FROM jsonb_array_elements(items) WITH ORDINALITY AS t(e, ord)), '[]'::jsonb);
END $$;

-- create_bill v2: also keeps the "basis" text on each line for the printed bill.
ALTER TABLE bill_items ADD COLUMN basis text;

CREATE OR REPLACE FUNCTION create_bill(p_society bigint, p_cycle bigint, p_property bigint, p_type text,
                            p_bill_date date, p_due_date date, p_items jsonb, p_user bigint, p_remarks text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  v_fy bigint; v_label text; v_prefix text; v_bill bigint; v_entry bigint; v_debtor bigint;
  v_sub numeric; v_cgst numeric; v_sgst numeric; v_lines jsonb;
BEGIN
  PERFORM assert_society(p_society);
  v_fy := fy_for(p_society, p_bill_date);
  SELECT label INTO v_label FROM financial_years WHERE society_id = p_society AND id = v_fy;
  SELECT bill_prefix INTO v_prefix FROM society_settings WHERE society_id = p_society;
  SELECT id INTO v_debtor FROM accounts WHERE society_id = p_society AND property_id = p_property;
  IF v_debtor IS NULL THEN RAISE EXCEPTION 'Property % has no receivable account', p_property; END IF;

  CREATE TEMP TABLE IF NOT EXISTS tmp_bill_items2 (
    ord int, charge_head_id bigint, income_account_id bigint, description text, quantity numeric, rate numeric,
    amount numeric, gst_rate numeric, hsn_sac text, basis text, cgst numeric, sgst numeric) ON COMMIT DROP;
  DELETE FROM tmp_bill_items2;
  INSERT INTO tmp_bill_items2 (ord, charge_head_id, income_account_id, description, quantity, rate, amount, gst_rate, hsn_sac, basis)
  SELECT t.ord, x.charge_head_id, x.income_account_id, x.description, coalesce(x.quantity,1), coalesce(x.rate, x.amount),
         round(x.amount,2), coalesce(x.gst_rate,0), x.hsn_sac, x.basis
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(e, ord),
       jsonb_to_record(t.e) AS x(charge_head_id bigint, income_account_id bigint, description text,
       quantity numeric, rate numeric, amount numeric, gst_rate numeric, hsn_sac text, basis text)
  WHERE x.amount > 0;
  UPDATE tmp_bill_items2 SET cgst = round(amount * gst_rate / 200, 2), sgst = round(amount * gst_rate / 200, 2);

  SELECT coalesce(sum(amount),0), coalesce(sum(cgst),0), coalesce(sum(sgst),0) INTO v_sub, v_cgst, v_sgst FROM tmp_bill_items2;
  IF v_sub = 0 THEN RAISE EXCEPTION 'Bill has no chargeable items'; END IF;

  INSERT INTO bills (society_id, billing_cycle_id, property_id, bill_no, bill_type, bill_date, due_date,
                     subtotal, cgst, sgst, total, remarks, created_by)
  VALUES (p_society, p_cycle, p_property,
          v_prefix || '/' || v_label || '/' || lpad(next_number(p_society, 'BILL', v_fy)::text, 4, '0'),
          p_type, p_bill_date, p_due_date, v_sub, v_cgst, v_sgst, v_sub + v_cgst + v_sgst, p_remarks, p_user)
  RETURNING id INTO v_bill;

  INSERT INTO bill_items (society_id, bill_id, charge_head_id, income_account_id, description, quantity, rate,
                          amount, gst_rate, cgst, sgst, hsn_sac, basis)
  SELECT p_society, v_bill, charge_head_id, income_account_id, description, quantity, rate,
         amount, gst_rate, cgst, sgst, hsn_sac, basis FROM tmp_bill_items2 ORDER BY ord;

  SELECT jsonb_build_array(jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'debit', v_sub + v_cgst + v_sgst))
         || coalesce((SELECT jsonb_agg(jsonb_build_object('account_id', income_account_id, 'credit', s))
                      FROM (SELECT income_account_id, sum(amount) s FROM tmp_bill_items2 GROUP BY income_account_id) g), '[]'::jsonb)
         || CASE WHEN v_cgst > 0 THEN jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society,'2100'), 'credit', v_cgst)) ELSE '[]'::jsonb END
         || CASE WHEN v_sgst > 0 THEN jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society,'2110'), 'credit', v_sgst)) ELSE '[]'::jsonb END
  INTO v_lines;

  v_entry := post_journal(p_society, p_bill_date, 'BILL', 'Maintenance bill', 'BILL', v_bill, p_user, v_lines);
  UPDATE bills SET journal_entry_id = v_entry WHERE society_id = p_society AND id = v_bill;

  PERFORM allocate_open(p_society, p_property);
  RETURN v_bill;
END $$;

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
    SELECT p.id FROM properties p
    WHERE p.society_id = p_society AND p.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.society_id = p_society AND b.billing_cycle_id = p_cycle
                      AND b.property_id = p.id AND b.status <> 'CANCELLED')
    ORDER BY p.wing NULLS FIRST, p.unit_no
  LOOP
    v_items := compute_bill_items(p_society, prop.id, c.period_start, v_months, c.bill_date);
    IF jsonb_array_length(v_items) > 0 THEN
      PERFORM create_bill(p_society, p_cycle, prop.id, 'REGULAR', c.bill_date, c.due_date, v_items, p_user, c.name);
      v_count := v_count + 1;
    END IF;
  END LOOP;

  UPDATE billing_cycles SET status = 'GENERATED' WHERE society_id = p_society AND id = p_cycle;
  RETURN v_count;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO society_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO society_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
