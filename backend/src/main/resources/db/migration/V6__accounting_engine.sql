-- V6: accounting engine. Business rules that must be atomic and testable live here.
-- All functions run as the caller (society_app), so Row-Level Security always applies.
-- The caller must have set app.current_society_id; p_society must match it.

CREATE FUNCTION assert_society(p_society bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF current_society_id() IS DISTINCT FROM p_society THEN
    RAISE EXCEPTION 'Society context mismatch';
  END IF;
END $$;

CREATE FUNCTION fy_for(p_society bigint, p_date date) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_id bigint; v_closed boolean;
BEGIN
  SELECT id, is_closed INTO v_id, v_closed FROM financial_years
  WHERE society_id = p_society AND p_date BETWEEN start_date AND end_date;
  IF v_id IS NULL THEN RAISE EXCEPTION 'No financial year defined for %', p_date; END IF;
  IF v_closed THEN RAISE EXCEPTION 'Financial year for % is closed', p_date; END IF;
  RETURN v_id;
END $$;

-- p_lines: [{"account_id":1,"property_id":null,"debit":100,"credit":0,"narration":"..."}]
CREATE FUNCTION post_journal(p_society bigint, p_date date, p_voucher text, p_narration text,
                             p_source_type text, p_source_id bigint, p_user bigint, p_lines jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_entry bigint; v_d numeric; v_c numeric;
BEGIN
  PERFORM assert_society(p_society);
  v_fy := fy_for(p_society, p_date);
  INSERT INTO journal_entries (society_id, financial_year_id, entry_no, entry_date, voucher_type,
                               narration, source_type, source_id, created_by)
  VALUES (p_society, v_fy, next_number(p_society, 'JE-' || p_voucher, v_fy), p_date, p_voucher,
          p_narration, p_source_type, p_source_id, p_user)
  RETURNING id INTO v_entry;

  INSERT INTO journal_lines (society_id, entry_id, account_id, property_id, debit, credit, narration)
  SELECT p_society, v_entry, x.account_id, x.property_id, coalesce(x.debit,0), coalesce(x.credit,0), x.narration
  FROM jsonb_to_recordset(p_lines) AS x(account_id bigint, property_id bigint, debit numeric, credit numeric, narration text)
  WHERE coalesce(x.debit,0) > 0 OR coalesce(x.credit,0) > 0;

  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0) INTO v_d, v_c
  FROM journal_lines WHERE society_id = p_society AND entry_id = v_entry;
  IF v_d <> v_c OR v_d = 0 THEN
    RAISE EXCEPTION 'Unbalanced or empty journal (debit %, credit %)', v_d, v_c;
  END IF;
  RETURN v_entry;
END $$;

CREATE FUNCTION account_by_code(p_society bigint, p_code text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  SELECT id INTO v FROM accounts WHERE society_id = p_society AND code = p_code;
  IF v IS NULL THEN RAISE EXCEPTION 'Account % not found', p_code; END IF;
  RETURN v;
END $$;

CREATE FUNCTION cash_or_bank_account(p_society bigint, p_mode text, p_bank_account bigint) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  IF p_mode = 'CASH' THEN RETURN account_by_code(p_society, '1000'); END IF;
  SELECT ledger_account_id INTO v FROM bank_accounts
  WHERE society_id = p_society AND is_active
    AND ((p_bank_account IS NOT NULL AND id = p_bank_account) OR (p_bank_account IS NULL AND is_default))
  ORDER BY id LIMIT 1;
  IF v IS NULL THEN RAISE EXCEPTION 'No bank account found; add a bank account first'; END IF;
  RETURN v;
END $$;

-- Apply any unallocated receipts (advances) to the unit's oldest open bills.
CREATE FUNCTION allocate_open(p_society bigint, p_property bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE pay record; b record; v_avail numeric; v_apply numeric;
BEGIN
  FOR pay IN
    SELECT id, amount, allocated_amount FROM payments
    WHERE society_id = p_society AND property_id = p_property AND status <> 'CANCELLED' AND amount > allocated_amount
    ORDER BY payment_date, id
  LOOP
    v_avail := pay.amount - pay.allocated_amount;
    FOR b IN
      SELECT id, total, paid_amount FROM bills
      WHERE society_id = p_society AND property_id = p_property AND status IN ('OPEN','PARTIAL') AND total > paid_amount
      ORDER BY due_date, id FOR UPDATE
    LOOP
      EXIT WHEN v_avail <= 0;
      v_apply := LEAST(v_avail, b.total - b.paid_amount);
      INSERT INTO payment_allocations (society_id, payment_id, bill_id, amount)
      VALUES (p_society, pay.id, b.id, v_apply);
      UPDATE bills SET paid_amount = paid_amount + v_apply,
             status = CASE WHEN paid_amount + v_apply >= total THEN 'PAID' ELSE 'PARTIAL' END
      WHERE society_id = p_society AND id = b.id;
      v_avail := v_avail - v_apply;
    END LOOP;
    UPDATE payments SET allocated_amount = amount - v_avail WHERE society_id = p_society AND id = pay.id;
  END LOOP;
END $$;

-- p_items: [{"charge_head_id":1,"income_account_id":9,"description":"..","quantity":1,"rate":1000,
--            "amount":1000,"gst_rate":0,"hsn_sac":null}]
CREATE FUNCTION create_bill(p_society bigint, p_cycle bigint, p_property bigint, p_type text,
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

  CREATE TEMP TABLE IF NOT EXISTS tmp_bill_items (
    charge_head_id bigint, income_account_id bigint, description text, quantity numeric, rate numeric,
    amount numeric, gst_rate numeric, hsn_sac text, cgst numeric, sgst numeric) ON COMMIT DROP;
  DELETE FROM tmp_bill_items;
  INSERT INTO tmp_bill_items (charge_head_id, income_account_id, description, quantity, rate, amount, gst_rate, hsn_sac)
  SELECT x.charge_head_id, x.income_account_id, x.description, coalesce(x.quantity,1), coalesce(x.rate, x.amount),
         round(x.amount,2), coalesce(x.gst_rate,0), x.hsn_sac
  FROM jsonb_to_recordset(p_items) AS x(charge_head_id bigint, income_account_id bigint, description text,
       quantity numeric, rate numeric, amount numeric, gst_rate numeric, hsn_sac text)
  WHERE x.amount > 0;
  UPDATE tmp_bill_items SET cgst = round(amount * gst_rate / 200, 2), sgst = round(amount * gst_rate / 200, 2);

  SELECT coalesce(sum(amount),0), coalesce(sum(cgst),0), coalesce(sum(sgst),0) INTO v_sub, v_cgst, v_sgst FROM tmp_bill_items;
  IF v_sub = 0 THEN RAISE EXCEPTION 'Bill has no chargeable items'; END IF;

  INSERT INTO bills (society_id, billing_cycle_id, property_id, bill_no, bill_type, bill_date, due_date,
                     subtotal, cgst, sgst, total, remarks, created_by)
  VALUES (p_society, p_cycle, p_property,
          v_prefix || '/' || v_label || '/' || lpad(next_number(p_society, 'BILL', v_fy)::text, 4, '0'),
          p_type, p_bill_date, p_due_date, v_sub, v_cgst, v_sgst, v_sub + v_cgst + v_sgst, p_remarks, p_user)
  RETURNING id INTO v_bill;

  INSERT INTO bill_items (society_id, bill_id, charge_head_id, income_account_id, description, quantity, rate,
                          amount, gst_rate, cgst, sgst, hsn_sac)
  SELECT p_society, v_bill, charge_head_id, income_account_id, description, quantity, rate,
         amount, gst_rate, cgst, sgst, hsn_sac FROM tmp_bill_items;

  -- Dr unit receivable (total) / Cr income heads / Cr GST payable
  SELECT jsonb_build_array(jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'debit', v_sub + v_cgst + v_sgst))
         || coalesce((SELECT jsonb_agg(jsonb_build_object('account_id', income_account_id, 'credit', s))
                      FROM (SELECT income_account_id, sum(amount) s FROM tmp_bill_items GROUP BY income_account_id) g), '[]'::jsonb)
         || CASE WHEN v_cgst > 0 THEN jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society,'2100'), 'credit', v_cgst)) ELSE '[]'::jsonb END
         || CASE WHEN v_sgst > 0 THEN jsonb_build_array(jsonb_build_object('account_id', account_by_code(p_society,'2110'), 'credit', v_sgst)) ELSE '[]'::jsonb END
  INTO v_lines;

  v_entry := post_journal(p_society, p_bill_date, 'BILL', 'Maintenance bill', 'BILL', v_bill, p_user, v_lines);
  UPDATE bills SET journal_entry_id = v_entry WHERE society_id = p_society AND id = v_bill;

  PERFORM allocate_open(p_society, p_property);   -- consume any advance already received
  RETURN v_bill;
END $$;

-- Bulk-generate one bill per active property for a cycle. Safe to re-run: units already billed are skipped.
-- Rates are per month; a quarterly cycle bills 3 x monthly amount.
-- GST: charged on GST-applicable heads only when the society is GST-registered AND the unit's monthly
-- amount for those heads exceeds the per-member monthly threshold (default 7,500) — confirm with your CA.
CREATE FUNCTION generate_cycle_bills(p_society bigint, p_cycle bigint, p_user bigint)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  c record; s record; prop record; v_items jsonb; v_months int; v_count int := 0;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO c FROM billing_cycles WHERE society_id = p_society AND id = p_cycle FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Billing cycle not found'; END IF;
  IF c.status = 'CLOSED' THEN RAISE EXCEPTION 'Billing cycle is closed'; END IF;
  SELECT * INTO s FROM society_settings WHERE society_id = p_society;
  v_months := CASE c.frequency WHEN 'QUARTERLY' THEN 3 ELSE 1 END;

  FOR prop IN
    SELECT p.* FROM properties p
    WHERE p.society_id = p_society AND p.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.society_id = p_society AND b.billing_cycle_id = p_cycle
                      AND b.property_id = p.id AND b.status <> 'CANCELLED')
    ORDER BY p.wing NULLS FIRST, p.unit_no
  LOOP
    WITH l AS (
      SELECT ch.id, ch.name, ch.income_account_id, ch.gst_applicable, ch.gst_rate, ch.hsn_sac,
             round(CASE ch.calc_type WHEN 'PER_SQFT' THEN r.rate * prop.area_sqft ELSE r.rate END, 2) AS monthly
      FROM charge_heads ch
      JOIN LATERAL (
        SELECT cr.rate FROM charge_rates cr
        WHERE cr.society_id = p_society AND cr.charge_head_id = ch.id
          AND cr.effective_from <= c.period_start AND (cr.effective_to IS NULL OR cr.effective_to >= c.period_start)
          AND (cr.property_id = prop.id
               OR (cr.property_id IS NULL AND cr.property_type = prop.property_type)
               OR (cr.property_id IS NULL AND cr.property_type IS NULL))
        ORDER BY (cr.property_id IS NOT NULL) DESC, (cr.property_type IS NOT NULL) DESC, cr.effective_from DESC
        LIMIT 1) r ON true
      WHERE ch.society_id = p_society AND ch.is_active AND ch.is_recurring
    ), t AS (
      SELECT l.*, sum(CASE WHEN gst_applicable THEN monthly ELSE 0 END) OVER () AS taxable_monthly FROM l
    )
    SELECT jsonb_agg(jsonb_build_object(
             'charge_head_id', id, 'income_account_id', income_account_id, 'description', name,
             'quantity', v_months, 'rate', monthly, 'amount', monthly * v_months,
             'gst_rate', CASE WHEN s.gst_registered AND gst_applicable AND taxable_monthly > s.gst_monthly_threshold
                              THEN gst_rate ELSE 0 END,
             'hsn_sac', hsn_sac) ORDER BY id)
    INTO v_items FROM t WHERE monthly > 0;

    IF v_items IS NOT NULL THEN
      PERFORM create_bill(p_society, p_cycle, prop.id, 'REGULAR', c.bill_date, c.due_date, v_items, p_user, c.name);
      v_count := v_count + 1;
    END IF;
  END LOOP;

  UPDATE billing_cycles SET status = 'GENERATED' WHERE society_id = p_society AND id = p_cycle;
  RETURN v_count;
END $$;

-- p_items: [{"charge_head_id":1,"description":"Plumbing repair","amount":2500,"gst_rate":null}]
CREATE FUNCTION create_adhoc_bill(p_society bigint, p_property bigint, p_bill_date date, p_due_date date,
                                  p_items jsonb, p_user bigint, p_remarks text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_gst boolean; v_norm jsonb;
BEGIN
  PERFORM assert_society(p_society);
  SELECT gst_registered INTO v_gst FROM society_settings WHERE society_id = p_society;
  SELECT jsonb_agg(jsonb_build_object(
           'charge_head_id', x.charge_head_id,
           'income_account_id', coalesce(x.income_account_id, ch.income_account_id),
           'description', coalesce(x.description, ch.name, 'Ad hoc charge'),
           'quantity', 1, 'rate', x.amount, 'amount', x.amount,
           'gst_rate', coalesce(x.gst_rate, CASE WHEN v_gst AND ch.gst_applicable THEN ch.gst_rate ELSE 0 END),
           'hsn_sac', ch.hsn_sac))
  INTO v_norm
  FROM jsonb_to_recordset(p_items) AS x(charge_head_id bigint, income_account_id bigint, description text, amount numeric, gst_rate numeric)
  LEFT JOIN charge_heads ch ON ch.society_id = p_society AND ch.id = x.charge_head_id;
  IF v_norm IS NULL THEN RAISE EXCEPTION 'No items supplied'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_norm) e WHERE e->>'income_account_id' IS NULL) THEN
    RAISE EXCEPTION 'Each item needs a charge head or an income account';
  END IF;
  RETURN create_bill(p_society, NULL, p_property, 'ADHOC', p_bill_date, p_due_date, v_norm, p_user, p_remarks);
END $$;

CREATE FUNCTION record_payment(p_society bigint, p_property bigint, p_date date, p_amount numeric, p_mode text,
                               p_reference text, p_bank_account bigint, p_remarks text, p_user bigint)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  v_fy bigint; v_label text; v_prefix text; v_pay bigint; v_entry bigint; v_debtor bigint; v_cash bigint;
BEGIN
  PERFORM assert_society(p_society);
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  v_fy := fy_for(p_society, p_date);
  SELECT label INTO v_label FROM financial_years WHERE society_id = p_society AND id = v_fy;
  SELECT receipt_prefix INTO v_prefix FROM society_settings WHERE society_id = p_society;
  SELECT id INTO v_debtor FROM accounts WHERE society_id = p_society AND property_id = p_property;
  IF v_debtor IS NULL THEN RAISE EXCEPTION 'Property not found'; END IF;
  v_cash := cash_or_bank_account(p_society, p_mode, p_bank_account);

  INSERT INTO payments (society_id, property_id, receipt_no, payment_date, amount, mode, reference_no,
                        bank_account_id, remarks, created_by)
  VALUES (p_society, p_property,
          v_prefix || '/' || v_label || '/' || lpad(next_number(p_society, 'RECEIPT', v_fy)::text, 4, '0'),
          p_date, p_amount, p_mode, nullif(p_reference,''), p_bank_account, p_remarks, p_user)
  RETURNING id INTO v_pay;

  v_entry := post_journal(p_society, p_date, 'RECEIPT', 'Maintenance receipt', 'PAYMENT', v_pay, p_user,
    jsonb_build_array(
      jsonb_build_object('account_id', v_cash,   'debit',  p_amount),
      jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'credit', p_amount)));
  UPDATE payments SET journal_entry_id = v_entry WHERE society_id = p_society AND id = v_pay;

  PERFORM allocate_open(p_society, p_property);
  RETURN v_pay;
END $$;

-- Expense lifecycle: DRAFT -> APPROVED (booked to creditors) -> PAID.
CREATE FUNCTION approve_expense(p_society bigint, p_expense bigint, p_user bigint) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE e record; v_entry bigint; v_gst numeric;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO e FROM expenses WHERE society_id = p_society AND id = p_expense FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Expense not found'; END IF;
  IF e.status <> 'DRAFT' THEN RAISE EXCEPTION 'Only draft expenses can be approved'; END IF;
  v_gst := e.cgst + e.sgst;
  v_entry := post_journal(p_society, e.expense_date, 'EXPENSE', left(e.description, 200), 'EXPENSE', e.id, p_user,
    jsonb_build_array(
      jsonb_build_object('account_id', e.expense_account_id, 'debit', e.amount),
      jsonb_build_object('account_id', account_by_code(p_society,'1300'), 'debit', v_gst),
      jsonb_build_object('account_id', account_by_code(p_society,'2000'), 'credit', e.total)));
  UPDATE expenses SET status = 'APPROVED', approved_by = p_user, approved_at = now(), journal_entry_id = v_entry
  WHERE society_id = p_society AND id = p_expense;
  RETURN v_entry;
END $$;

CREATE FUNCTION pay_expense(p_society bigint, p_expense bigint, p_date date, p_mode text, p_reference text,
                            p_bank_account bigint, p_user bigint) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE e record; v_entry bigint; v_src bigint;
BEGIN
  PERFORM assert_society(p_society);
  SELECT * INTO e FROM expenses WHERE society_id = p_society AND id = p_expense FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Expense not found'; END IF;
  IF e.status <> 'APPROVED' THEN RAISE EXCEPTION 'Only approved expenses can be paid'; END IF;
  v_src := cash_or_bank_account(p_society, p_mode, p_bank_account);
  v_entry := post_journal(p_society, p_date, 'PAYMENT', left(e.description, 200), 'EXPENSE', e.id, p_user,
    jsonb_build_array(
      jsonb_build_object('account_id', account_by_code(p_society,'2000'), 'debit', e.total),
      jsonb_build_object('account_id', v_src, 'credit', e.total)));
  UPDATE expenses SET status = 'PAID', paid_on = p_date, payment_mode = p_mode, payment_reference = nullif(p_reference,''),
         bank_account_id = p_bank_account, payment_entry_id = v_entry
  WHERE society_id = p_society AND id = p_expense;
  RETURN v_entry;
END $$;

-- Trial balance. Unit sub-ledgers roll up into 'Maintenance Receivable'.
CREATE FUNCTION trial_balance(p_society bigint, p_from date, p_to date)
RETURNS TABLE (account_id bigint, code text, name text, account_type text, debit numeric, credit numeric)
LANGUAGE sql STABLE AS $$
  SELECT r.id, r.code, r.name, r.account_type,
         greatest(sum(l.debit) - sum(l.credit), 0), greatest(sum(l.credit) - sum(l.debit), 0)
  FROM journal_lines l
  JOIN journal_entries e ON e.society_id = l.society_id AND e.id = l.entry_id
  JOIN accounts a ON a.society_id = l.society_id AND a.id = l.account_id
  JOIN accounts r ON r.society_id = a.society_id AND r.id = CASE WHEN a.property_id IS NOT NULL THEN a.parent_id ELSE a.id END
  WHERE l.society_id = p_society AND e.entry_date BETWEEN p_from AND p_to
  GROUP BY r.id, r.code, r.name, r.account_type
  ORDER BY r.code
$$;
