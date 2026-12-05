-- V9: optional rounding of every bill line to whole rupees (as many societies print their bills),
-- and cleaner "basis" text on bill lines.
ALTER TABLE society_settings ADD COLUMN round_to_rupee boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION compute_bill_items(p_society bigint, p_property bigint, p_period_start date,
                                              p_months int, p_bill_date date)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  s record; prop record; h record; v record; rate_v numeric; amt numeric; mult numeric; n int;
  items jsonb := '[]'::jsonb; amounts jsonb := '{}'::jsonb; taxable_monthly numeric := 0;
  basis text; arrears numeric; interest numeric; dp int;
BEGIN
  SELECT * INTO s FROM society_settings WHERE society_id = p_society;
  SELECT * INTO prop FROM properties WHERE society_id = p_society AND id = p_property;
  IF prop.id IS NULL THEN RAISE EXCEPTION 'Unit not found'; END IF;
  dp := CASE WHEN s.round_to_rupee THEN 0 ELSE 2 END;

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
      amt := round(rate_v * prop.area_sqft * mult, dp);
      basis := trim_scale(prop.area_sqft) || ' sq ft × ₹' || trim_scale(rate_v) || CASE WHEN mult > 1 THEN ' × ' || mult || ' months' ELSE '' END;
    ELSIF h.calc_type = 'PERCENT_OF_HEAD' THEN
      amt := round(coalesce((amounts->>h.base_head_id::text)::numeric, 0) * rate_v / 100, dp);
      basis := trim_scale(rate_v) || '% of ' || coalesce((SELECT name FROM charge_heads WHERE society_id = p_society AND id = h.base_head_id), 'base charge');
    ELSE
      amt := round(rate_v * mult, dp);
      basis := CASE WHEN mult > 1 THEN '₹' || trim_scale(rate_v) || ' × ' || mult || ' months' ELSE 'Fixed' END;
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
        'basis', trim_scale(s.interest_rate_pct) || '% p.a. on ₹' || trim_scale(arrears) || ' overdue',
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


-- GST is calculated on the rounded line, and is itself rounded to the rupee when rounding is on.
CREATE OR REPLACE FUNCTION bill_gst_half(p_society bigint, p_amount numeric, p_rate numeric) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT round(p_amount * p_rate / 200, CASE WHEN (SELECT round_to_rupee FROM society_settings WHERE society_id = p_society) THEN 0 ELSE 2 END)
$$;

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
  UPDATE tmp_bill_items2 SET cgst = bill_gst_half(p_society, amount, gst_rate), sgst = bill_gst_half(p_society, amount, gst_rate);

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


GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
