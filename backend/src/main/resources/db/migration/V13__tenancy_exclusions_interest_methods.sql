-- V13: tenancy dates (pro-rata non-occupancy), per-unit charge exclusions, selectable interest methods.

ALTER TABLE properties ADD COLUMN let_out_from date;
ALTER TABLE properties ADD COLUMN let_out_until date;
ALTER TABLE properties ADD COLUMN tenant_name text;
ALTER TABLE properties ADD CONSTRAINT properties_let_out_chk CHECK (let_out_until IS NULL OR let_out_from IS NULL OR let_out_until >= let_out_from);

-- Charge heads that are not billed to a particular unit (e.g. no parking charge for a shop, NOC waived).
CREATE TABLE property_charge_exclusions (
  society_id     bigint NOT NULL REFERENCES societies(id),
  property_id    bigint NOT NULL,
  charge_head_id bigint NOT NULL,
  reason         text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (society_id, property_id, charge_head_id),
  FOREIGN KEY (society_id, property_id)    REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, charge_head_id) REFERENCES charge_heads (society_id, id)
);
ALTER TABLE property_charge_exclusions ENABLE ROW LEVEL SECURITY;
ALTER TABLE property_charge_exclusions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON property_charge_exclusions USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());

-- How interest on late payment is worked out.
--   CALENDAR_MONTH : 1 month's interest for every calendar month (or part) a bill stays unpaid after its due date
--                    (paid after due date in the same month = 1 month, next month = 2, ...).
--   PER_30_DAYS    : 1 month's interest for every started 30 days after the due date.
--   DAILY          : simple interest for the exact number of days paid late.
--   CYCLE          : rate × months in the new bill on everything overdue on the bill date.
--   FLAT           : a fixed late fee for each bill overdue on the new bill date.
--   NONE           : no interest.
ALTER TABLE society_settings ADD COLUMN interest_method text NOT NULL DEFAULT 'CYCLE'
  CHECK (interest_method IN ('NONE','CALENDAR_MONTH','PER_30_DAYS','DAILY','CYCLE','FLAT'));
ALTER TABLE society_settings ADD COLUMN interest_flat_fee numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE society_settings ADD COLUMN interest_min_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE society_settings ADD COLUMN interest_on_interest boolean NOT NULL DEFAULT false;

-- Unpaid part of a bill at the start of day p_at (payments dated before p_at count as paid).
-- Without interest_on_interest, earlier interest lines on the bill are not charged interest again.
CREATE OR REPLACE FUNCTION bill_unpaid_at(p_society bigint, p_bill bigint, p_at date, p_on_interest boolean)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT greatest(0, b.total
    - coalesce((SELECT sum(pa.amount) FROM payment_allocations pa JOIN payments p ON p.society_id = pa.society_id AND p.id = pa.payment_id
                WHERE pa.society_id = b.society_id AND pa.bill_id = b.id AND p.status <> 'CANCELLED' AND p.payment_date < p_at), 0)
    - CASE WHEN p_on_interest THEN 0 ELSE coalesce((SELECT sum(bi.amount + bi.cgst + bi.sgst) FROM bill_items bi JOIN charge_heads ch ON ch.society_id = bi.society_id AND ch.id = bi.charge_head_id
                WHERE bi.society_id = b.society_id AND bi.bill_id = b.id AND ch.calc_type = 'INTEREST'), 0) END)
  FROM bills b WHERE b.society_id = p_society AND b.id = p_bill
$$;

-- Interest to charge on the bill dated p_bill_date for delays since the unit's previous regular bill.
-- Each month / day of delay is charged exactly once: in the first bill dated after it.
CREATE OR REPLACE FUNCTION late_interest(p_society bigint, p_property bigint, p_bill_date date, p_months int,
                                         OUT amount numeric, OUT basis text)
LANGUAGE plpgsql STABLE AS $$
DECLARE s record; b record; v_w0 date; v_late date; v_n int; v_sum numeric; v_part numeric; v_parts text[] := '{}'; v_total numeric := 0; m record;
BEGIN
  amount := 0; basis := NULL;
  SELECT * INTO s FROM society_settings WHERE society_id = p_society;
  IF s.interest_method = 'NONE' OR (s.interest_method <> 'FLAT' AND coalesce(s.interest_rate_pct, 0) <= 0)
     OR (s.interest_method = 'FLAT' AND s.interest_flat_fee <= 0) THEN RETURN; END IF;
  SELECT max(bill_date) INTO v_w0 FROM bills
  WHERE society_id = p_society AND property_id = p_property AND status <> 'CANCELLED' AND bill_type = 'REGULAR' AND bill_date < p_bill_date;
  v_w0 := coalesce(v_w0, date '1900-01-01');

  FOR b IN SELECT id, bill_no, due_date FROM bills
           WHERE society_id = p_society AND property_id = p_property AND status <> 'CANCELLED' AND bill_date < p_bill_date
             AND due_date + s.grace_days < p_bill_date
           ORDER BY due_date, id LOOP
    v_late := b.due_date + s.grace_days + 1;          -- first day the bill is late
    v_n := 0; v_sum := 0;
    IF s.interest_method = 'CALENDAR_MONTH' THEN
      FOR m IN SELECT greatest(g::date, v_late) AS t FROM generate_series(date_trunc('month', v_late), p_bill_date - 1, interval '1 month') g LOOP
        CONTINUE WHEN m.t < v_w0 OR m.t >= p_bill_date;
        v_part := bill_unpaid_at(p_society, b.id, m.t, s.interest_on_interest);
        IF v_part > 0 THEN v_n := v_n + 1; v_sum := v_sum + v_part * s.interest_rate_pct / 1200; END IF;
      END LOOP;
    ELSIF s.interest_method = 'PER_30_DAYS' THEN
      FOR m IN SELECT g::date AS t FROM generate_series(v_late, p_bill_date - 1, interval '30 days') g LOOP
        CONTINUE WHEN m.t < v_w0;
        v_part := bill_unpaid_at(p_society, b.id, m.t, s.interest_on_interest);
        IF v_part > 0 THEN v_n := v_n + 1; v_sum := v_sum + v_part * s.interest_rate_pct / 1200; END IF;
      END LOOP;
    ELSIF s.interest_method = 'DAILY' THEN
      FOR m IN SELECT g::date AS t FROM generate_series(greatest(v_late, v_w0), p_bill_date - 1, interval '1 day') g LOOP
        v_part := bill_unpaid_at(p_society, b.id, m.t, s.interest_on_interest);
        IF v_part > 0 THEN v_n := v_n + 1; v_sum := v_sum + v_part * s.interest_rate_pct / 36500; END IF;
      END LOOP;
    ELSIF s.interest_method = 'CYCLE' THEN
      v_part := bill_unpaid_at(p_society, b.id, p_bill_date, s.interest_on_interest);
      IF v_part > 0 THEN v_n := p_months; v_sum := v_part * s.interest_rate_pct / 100 * p_months / 12; END IF;
    ELSIF s.interest_method = 'FLAT' THEN
      IF bill_unpaid_at(p_society, b.id, p_bill_date, true) > 0 AND v_late >= v_w0 THEN v_n := 1; v_sum := s.interest_flat_fee; END IF;
    END IF;
    IF v_sum > 0 THEN
      v_total := v_total + v_sum;
      v_parts := v_parts || (b.bill_no || ': ' || CASE s.interest_method
        WHEN 'DAILY' THEN v_n || ' day' || CASE WHEN v_n > 1 THEN 's' ELSE '' END
        WHEN 'FLAT' THEN 'late fee'
        ELSE v_n || ' month' || CASE WHEN v_n > 1 THEN 's' ELSE '' END END || ' ₹' || trim_scale(round(v_sum, 2)));
    END IF;
  END LOOP;

  amount := round(v_total, 0);
  IF amount < greatest(s.interest_min_amount, 1) THEN amount := 0; RETURN; END IF;
  basis := CASE s.interest_method
             WHEN 'CALENDAR_MONTH' THEN trim_scale(s.interest_rate_pct) || '% p.a. (' || trim_scale(round(s.interest_rate_pct / 12, 2)) || '% per month late) — '
             WHEN 'PER_30_DAYS' THEN trim_scale(s.interest_rate_pct) || '% p.a. per 30 days late — '
             WHEN 'DAILY' THEN trim_scale(s.interest_rate_pct) || '% p.a. for days late — '
             WHEN 'CYCLE' THEN trim_scale(s.interest_rate_pct) || '% p.a. on overdue dues — '
             ELSE 'Late fee ₹' || trim_scale(s.interest_flat_fee) || ' per overdue bill — ' END
           || array_to_string(v_parts[1:4], '; ') || CASE WHEN cardinality(v_parts) > 4 THEN '; +' || (cardinality(v_parts) - 4) || ' more' ELSE '' END;
END $$;

CREATE OR REPLACE FUNCTION compute_bill_items(p_society bigint, p_property bigint, p_period_start date,
                                   p_months int, p_bill_date date, p_cycle bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  s record; prop record; h record; v record; rate_v numeric; amt numeric; mult numeric; n int;
  items jsonb := '[]'::jsonb; amounts jsonb := '{}'::jsonb; taxable_monthly numeric := 0;
  basis text; arrears numeric; interest numeric; dp int; v_scheme bigint; v_cost numeric; v_units numeric;
  v_ten int; li record;
BEGIN
  SELECT * INTO s FROM society_settings WHERE society_id = p_society;
  SELECT * INTO prop FROM properties WHERE society_id = p_society AND id = p_property;
  IF prop.id IS NULL THEN RAISE EXCEPTION 'Unit not found'; END IF;
  dp := CASE WHEN s.round_to_rupee THEN 0 ELSE 2 END;
  v_scheme := scheme_for_property(p_society, p_property);
  -- Months of this cycle in which the unit is let out (for non-occupancy and other tenant-only charges).
  v_ten := p_months;
  IF prop.let_out_from IS NOT NULL OR prop.let_out_until IS NOT NULL THEN
    SELECT count(*) INTO v_ten
    FROM generate_series(date_trunc('month', p_period_start), date_trunc('month', p_period_start) + make_interval(months => p_months - 1), interval '1 month') m
    WHERE (prop.let_out_from IS NULL OR m >= date_trunc('month', prop.let_out_from))
      AND (prop.let_out_until IS NULL OR m <= date_trunc('month', prop.let_out_until));
  END IF;

  FOR h IN
    SELECT * FROM charge_heads
    WHERE society_id = p_society AND is_active AND is_recurring AND calc_type NOT IN ('MANUAL','INTEREST')
      AND (scheme_id IS NULL OR scheme_id = v_scheme)
    ORDER BY (calc_type = 'PERCENT_OF_HEAD'), sort_order, id
  LOOP
    -- Tenant-only heads: unit let out now (or until a date inside this cycle), from the month it was let out.
    CONTINUE WHEN h.occupancy = 'TENANTED' AND (v_ten = 0 OR (prop.occupancy IS DISTINCT FROM 'TENANTED' AND prop.let_out_until IS NULL));
    CONTINUE WHEN h.occupancy IS NOT NULL AND h.occupancy <> 'TENANTED' AND prop.occupancy IS DISTINCT FROM h.occupancy;
    -- Heads switched off for this unit.
    CONTINUE WHEN EXISTS (SELECT 1 FROM property_charge_exclusions x WHERE x.society_id = p_society AND x.property_id = p_property AND x.charge_head_id = h.id);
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
    IF h.occupancy = 'TENANTED' AND v_ten < p_months THEN
      amt := round(amt * v_ten / p_months, dp);
      basis := basis || ' × ' || v_ten || '/' || p_months || ' month' || CASE WHEN p_months > 1 THEN 's' ELSE '' END || ' let out'
               || CASE WHEN prop.let_out_from IS NOT NULL THEN ' (from ' || to_char(prop.let_out_from, 'DD-Mon-YYYY') || ')' ELSE '' END;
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

  -- Interest on late payment, by the society's chosen method (not charged while an approved deferment waives it).
  SELECT * INTO h FROM charge_heads WHERE society_id = p_society AND calc_type = 'INTEREST' AND is_active
    AND (scheme_id IS NULL OR scheme_id = v_scheme)
    AND NOT EXISTS (SELECT 1 FROM property_charge_exclusions x WHERE x.society_id = p_society AND x.property_id = p_property AND x.charge_head_id = charge_heads.id)
  LIMIT 1;
  IF h.id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM bill_deferments d WHERE d.society_id = p_society AND d.property_id = p_property AND d.status = 'ACTIVE'
         AND d.waive_interest AND p_bill_date BETWEEN d.from_date AND d.until_date) THEN
    SELECT * INTO li FROM late_interest(p_society, p_property, p_bill_date, p_months);
    interest := li.amount;
    IF interest > 0 THEN
      items := items || jsonb_build_object(
        'charge_head_id', h.id, 'income_account_id', h.income_account_id, 'description', h.name,
        'quantity', 1, 'rate', interest, 'amount', interest, 'hsn_sac', coalesce(h.hsn_sac, s.sac_code),
        'basis', li.basis,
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

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO society_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO society_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
