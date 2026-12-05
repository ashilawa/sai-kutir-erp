-- V12: manual journal vouchers & cash book, saved charge-head templates, opening balances.

-- Offset account for members' opening balances (arrears / advances brought forward).
INSERT INTO accounts (society_id, code, name, account_type, tally_group, is_system)
SELECT id, '3900', 'Opening Balance Adjustment', 'EQUITY', 'Reserves & Surplus', true FROM societies
ON CONFLICT (society_id, code) DO NOTHING;

-- Charge-head setups saved by the society so they can be re-applied later (heads, default / unit-type rates, parking slabs).
CREATE TABLE charge_templates (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  name        text NOT NULL,
  description text,
  heads       jsonb NOT NULL,
  created_by  bigint REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, name)
);
ALTER TABLE charge_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE charge_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON charge_templates USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());

-- Manual vouchers keep a reference (cheque no, bill no) and who paid / was paid.
ALTER TABLE journal_entries ADD COLUMN reference text;
ALTER TABLE journal_entries ADD COLUMN party text;

-- Branch shown with the bank details printed on bills.
ALTER TABLE bank_accounts ADD COLUMN branch text;

-- Posts a manual voucher (JOURNAL / PAYMENT / RECEIPT / CONTRA) with its reference and party.
-- p_reverses: id of the entry being reversed (for corrections), else null.
CREATE OR REPLACE FUNCTION post_voucher(p_society bigint, p_date date, p_voucher text, p_narration text, p_reference text,
                                        p_party text, p_user bigint, p_lines jsonb, p_reverses bigint DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_entry bigint; v_d numeric; v_c numeric;
BEGIN
  PERFORM assert_society(p_society);
  IF p_voucher NOT IN ('JOURNAL','PAYMENT','RECEIPT','CONTRA') THEN RAISE EXCEPTION 'Unknown voucher type %', p_voucher; END IF;
  v_fy := fy_for(p_society, p_date);
  INSERT INTO journal_entries (society_id, financial_year_id, entry_no, entry_date, voucher_type, narration, source_type,
                               reverses_entry_id, created_by, reference, party)
  VALUES (p_society, v_fy, next_number(p_society, 'JE-' || p_voucher, v_fy), p_date, p_voucher, p_narration, 'VOUCHER',
          p_reverses, p_user, nullif(trim(p_reference), ''), nullif(trim(p_party), ''))
  RETURNING id INTO v_entry;
  INSERT INTO journal_lines (society_id, entry_id, account_id, property_id, debit, credit, narration)
  SELECT p_society, v_entry, x.account_id, x.property_id, round(coalesce(x.debit,0), 2), round(coalesce(x.credit,0), 2), x.narration
  FROM jsonb_to_recordset(p_lines) AS x(account_id bigint, property_id bigint, debit numeric, credit numeric, narration text)
  WHERE coalesce(x.debit,0) > 0 OR coalesce(x.credit,0) > 0;
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0) INTO v_d, v_c FROM journal_lines WHERE society_id = p_society AND entry_id = v_entry;
  IF v_d <> v_c OR v_d = 0 THEN RAISE EXCEPTION 'Voucher does not balance (debit %, credit %)', v_d, v_c; END IF;
  RETURN v_entry;
END $$;

-- Opening balance of one unit as on p_date. Positive = arrears (OPENING bill: Dr unit, Cr 3900);
-- negative = advance (credit note: Dr 3900, Cr unit, settles later bills). Replaces an earlier opening entry of the unit.
CREATE OR REPLACE FUNCTION set_opening_balance(p_society bigint, p_property bigint, p_date date, p_amount numeric, p_user bigint, p_note text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_label text; v_debtor bigint; v_ob bigint; v_entry bigint; v_id bigint; v_amt numeric; old record;
BEGIN
  PERFORM assert_society(p_society);
  v_amt := round(coalesce(p_amount, 0), 2);
  SELECT id INTO v_debtor FROM accounts WHERE society_id = p_society AND property_id = p_property;
  IF v_debtor IS NULL THEN RAISE EXCEPTION 'Unit has no receivable account'; END IF;
  v_ob := account_by_code(p_society, '3900');
  -- remove the previous opening balance (cancel the bill / reverse the credit)
  FOR old IN SELECT id FROM bills WHERE society_id = p_society AND property_id = p_property AND bill_type = 'OPENING' AND status <> 'CANCELLED' LOOP
    PERFORM cancel_bill(p_society, old.id, p_user, 'Opening balance replaced');
  END LOOP;
  FOR old IN SELECT id, amount, journal_entry_id, receipt_no FROM payments
             WHERE society_id = p_society AND property_id = p_property AND mode = 'ADJUSTMENT' AND receipt_no LIKE 'OB/%' AND status <> 'CANCELLED' LOOP
    DELETE FROM payment_allocations WHERE society_id = p_society AND payment_id = old.id;
    UPDATE payments SET status = 'CANCELLED', allocated_amount = 0 WHERE society_id = p_society AND id = old.id;
    PERFORM post_journal(p_society, p_date, 'OPENING', 'Reversal of opening advance ' || old.receipt_no, 'OPENING_CANCEL', old.id, p_user,
      jsonb_build_array(jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'debit', old.amount),
                        jsonb_build_object('account_id', v_ob, 'credit', old.amount)));
    -- re-open bills that this advance had settled
    UPDATE bills b SET paid_amount = coalesce((SELECT sum(amount) FROM payment_allocations pa WHERE pa.society_id = b.society_id AND pa.bill_id = b.id), 0)
    WHERE b.society_id = p_society AND b.property_id = p_property AND b.status <> 'CANCELLED';
    UPDATE bills SET status = CASE WHEN paid_amount = 0 THEN 'OPEN' WHEN paid_amount < total THEN 'PARTIAL' ELSE 'PAID' END
    WHERE society_id = p_society AND property_id = p_property AND status <> 'CANCELLED';
  END LOOP;
  IF v_amt = 0 THEN PERFORM allocate_open(p_society, p_property); RETURN NULL; END IF;

  v_fy := fy_for(p_society, p_date);
  SELECT label INTO v_label FROM financial_years WHERE society_id = p_society AND id = v_fy;
  IF v_amt > 0 THEN
    v_entry := post_journal(p_society, p_date, 'OPENING', coalesce(p_note, 'Opening balance (arrears brought forward)'), 'OPENING', p_property, p_user,
      jsonb_build_array(jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'debit', v_amt),
                        jsonb_build_object('account_id', v_ob, 'credit', v_amt)));
    INSERT INTO bills (society_id, property_id, bill_no, bill_type, bill_date, due_date, subtotal, total, status, journal_entry_id, remarks, created_by)
    VALUES (p_society, p_property, 'OB/' || v_label || '/' || lpad(next_number(p_society, 'OPENING', v_fy)::text, 4, '0'), 'OPENING',
            p_date, p_date, v_amt, v_amt, 'OPEN', v_entry, coalesce(p_note, 'Opening balance'), p_user)
    RETURNING id INTO v_id;
    INSERT INTO bill_items (society_id, bill_id, income_account_id, description, quantity, rate, amount)
    VALUES (p_society, v_id, v_ob, 'Opening balance / arrears as on ' || to_char(p_date, 'DD-Mon-YYYY'), 1, v_amt, v_amt);
  ELSE
    v_amt := -v_amt;
    v_entry := post_journal(p_society, p_date, 'OPENING', coalesce(p_note, 'Opening balance (advance brought forward)'), 'OPENING', p_property, p_user,
      jsonb_build_array(jsonb_build_object('account_id', v_ob, 'debit', v_amt),
                        jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'credit', v_amt)));
    INSERT INTO payments (society_id, property_id, receipt_no, payment_date, amount, mode, remarks, created_by, status, journal_entry_id)
    VALUES (p_society, p_property, 'OB/' || v_label || '/A' || lpad(next_number(p_society, 'OPENING', v_fy)::text, 4, '0'), p_date, v_amt,
            'ADJUSTMENT', 'Opening advance', p_user, 'VERIFIED', v_entry)
    RETURNING id INTO v_id;
  END IF;
  PERFORM allocate_open(p_society, p_property);
  RETURN v_id;
END $$;

-- Generate a cycle's bills for selected units only (e.g. a sample run); the cycle stays open for the rest.
CREATE OR REPLACE FUNCTION generate_cycle_bills_for(p_society bigint, p_cycle bigint, p_user bigint, p_props bigint[])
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
    WHERE u.property_id = ANY(p_props)
      AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.society_id = p_society AND b.billing_cycle_id = p_cycle
                      AND b.property_id = u.property_id AND b.status <> 'CANCELLED')
  LOOP
    v_items := compute_bill_items(p_society, prop.id, c.period_start, v_months, c.bill_date, p_cycle);
    IF jsonb_array_length(v_items) > 0 THEN
      PERFORM create_bill(p_society, p_cycle, prop.id, 'REGULAR', c.bill_date, c.due_date, v_items, p_user, c.name);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  DELETE FROM proforma_bills WHERE society_id = p_society AND billing_cycle_id = p_cycle AND property_id = ANY(p_props);
  RETURN v_count;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO society_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO society_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
