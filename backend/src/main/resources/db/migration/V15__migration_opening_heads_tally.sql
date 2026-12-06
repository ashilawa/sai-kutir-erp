-- V15: migration from another system.
--  * Head-wise opening balances per unit (arrears by charge head, interest on arrears, GST on arrears, advance).
--  * Tally import: ledger names / groups on accounts, imported vouchers de-duplicated by their Tally id.
--  * Financial years before the first one can be added for historical data.

-- Tally ledger name used for matching, the ledger's own Tally group (may be a sub-group such as "Prepaid Expenses")
-- and the primary Tally group it rolls up to (drives the balance-sheet section).
ALTER TABLE accounts ADD COLUMN tally_name text;
ALTER TABLE accounts ADD COLUMN tally_primary text;
UPDATE accounts SET tally_primary = tally_group WHERE tally_primary IS NULL;

ALTER TABLE journal_entries ADD COLUMN external_id text;
CREATE UNIQUE INDEX journal_entries_external_uq ON journal_entries (society_id, external_id) WHERE external_id IS NOT NULL;

-- April–March financial year containing p_date; created when missing (for historical imports).
CREATE OR REPLACE FUNCTION ensure_fy(p_society bigint, p_date date) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_id bigint; v_start date;
BEGIN
  SELECT id INTO v_id FROM financial_years WHERE society_id = p_society AND p_date BETWEEN start_date AND end_date;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_start := make_date(CASE WHEN extract(month FROM p_date) >= 4 THEN extract(year FROM p_date)::int ELSE extract(year FROM p_date)::int - 1 END, 4, 1);
  INSERT INTO financial_years (society_id, label, start_date, end_date)
  VALUES (p_society, extract(year FROM v_start)::int || '-' || lpad(((extract(year FROM v_start)::int + 1) % 100)::text, 2, '0'),
          v_start, (v_start + interval '1 year' - interval '1 day')::date)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- (V12 version, now also used for un-posted advances and dates in earlier financial years)
-- Opening balance of one unit as on p_date. Positive = arrears (OPENING bill: Dr unit, Cr 3900);
-- negative = advance (credit note: Dr 3900, Cr unit, settles later bills). Replaces an earlier opening entry of the unit.
CREATE OR REPLACE FUNCTION set_opening_balance(p_society bigint, p_property bigint, p_date date, p_amount numeric, p_user bigint, p_note text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_label text; v_debtor bigint; v_ob bigint; v_entry bigint; v_id bigint; v_amt numeric; old record;
BEGIN
  PERFORM assert_society(p_society);
  PERFORM ensure_fy(p_society, p_date);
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
    IF old.journal_entry_id IS NOT NULL THEN   -- advances recorded without an entry (ledger imported) have nothing to reverse
      PERFORM post_journal(p_society, p_date, 'OPENING', 'Reversal of opening advance ' || old.receipt_no, 'OPENING_CANCEL', old.id, p_user,
        jsonb_build_array(jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'debit', old.amount),
                          jsonb_build_object('account_id', v_ob, 'credit', old.amount)));
    END IF;
    -- re-open bills that this advance had settled
    UPDATE bills b SET paid_amount = coalesce((SELECT sum(amount) FROM payment_allocations pa WHERE pa.society_id = b.society_id AND pa.bill_id = b.id), 0)
    WHERE b.society_id = p_society AND b.property_id = p_property AND b.status <> 'CANCELLED';
    UPDATE bills SET status = CASE WHEN paid_amount = 0 THEN 'OPEN' WHEN paid_amount < total THEN 'PARTIAL' ELSE 'PAID' END
    WHERE society_id = p_society AND property_id = p_property AND status <> 'CANCELLED';
  END LOOP;
  IF v_amt = 0 THEN PERFORM allocate_open(p_society, p_property); RETURN NULL; END IF;

  v_fy := ensure_fy(p_society, p_date);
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

-- Opening balance of one unit split by head.
--  p_items: [{"head_id": 12, "amount": 4500, "description": "Maintenance Q3"}, {"head_id": null, "amount": 405, "description": "CGST on arrears"} ...]
--  p_advance: amount paid in advance (credit), settles later bills.
--  p_post: true = post Dr unit / Cr 3900 Opening Balance Adjustment. false = the unit's ledger already carries this balance
--          (e.g. imported from Tally); only the bill is recorded so receipts and interest work head-wise.
-- Interest lines (head of type INTEREST) never attract further interest unless "interest on interest" is on.
-- GST lines are carried as plain amounts: the GST was charged (and is in the GST ledgers) in the old system, so it is not output GST again.
CREATE OR REPLACE FUNCTION set_opening_balance_items(p_society bigint, p_property bigint, p_date date, p_due date, p_items jsonb,
                                                     p_advance numeric, p_post boolean, p_user bigint, p_note text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_label text; v_debtor bigint; v_ob bigint; v_entry bigint; v_id bigint; v_tot numeric; v_adv numeric;
BEGIN
  PERFORM assert_society(p_society);
  PERFORM set_opening_balance(p_society, p_property, p_date, 0, p_user, NULL);   -- removes the previous opening balance
  SELECT id INTO v_debtor FROM accounts WHERE society_id = p_society AND property_id = p_property;
  v_ob := account_by_code(p_society, '3900');
  v_fy := ensure_fy(p_society, p_date);
  SELECT label INTO v_label FROM financial_years WHERE society_id = p_society AND id = v_fy;
  SELECT coalesce(sum(round((e->>'amount')::numeric, 2)), 0) INTO v_tot FROM jsonb_array_elements(coalesce(p_items, '[]')) e
  WHERE coalesce((e->>'amount')::numeric, 0) > 0;
  v_adv := round(coalesce(p_advance, 0), 2);

  IF v_tot > 0 THEN
    IF p_post THEN
      v_entry := post_journal(p_society, p_date, 'OPENING', coalesce(p_note, 'Opening balance (arrears brought forward, head-wise)'), 'OPENING', p_property, p_user,
        jsonb_build_array(jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'debit', v_tot),
                          jsonb_build_object('account_id', v_ob, 'credit', v_tot)));
    END IF;
    INSERT INTO bills (society_id, property_id, bill_no, bill_type, bill_date, due_date, subtotal, total, status, journal_entry_id, remarks, created_by)
    VALUES (p_society, p_property, 'OB/' || v_label || '/' || lpad(next_number(p_society, 'OPENING', v_fy)::text, 4, '0'), 'OPENING',
            p_date, coalesce(p_due, p_date), v_tot, v_tot, 'OPEN', v_entry,
            coalesce(p_note, 'Opening balance') || CASE WHEN p_post THEN '' ELSE ' (ledger balance already imported)' END, p_user)
    RETURNING id INTO v_id;
    INSERT INTO bill_items (society_id, bill_id, charge_head_id, income_account_id, description, quantity, rate, amount, basis)
    SELECT p_society, v_id, nullif(e->>'head_id', '')::bigint,
           v_ob,   -- income was booked in the old books; the head is kept for display, receipts and interest
           coalesce(nullif(trim(e->>'description'), ''), (SELECT ch.name FROM charge_heads ch WHERE ch.society_id = p_society AND ch.id = nullif(e->>'head_id', '')::bigint), 'Arrears'),
           1, round((e->>'amount')::numeric, 2), round((e->>'amount')::numeric, 2),
           'Arrears brought forward as on ' || to_char(p_date, 'DD-Mon-YYYY')
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(e, n)
    WHERE coalesce((e->>'amount')::numeric, 0) > 0
    ORDER BY n;
  END IF;

  IF v_adv > 0 THEN
    IF p_post THEN
      v_entry := post_journal(p_society, p_date, 'OPENING', coalesce(p_note, 'Opening balance (advance brought forward)'), 'OPENING', p_property, p_user,
        jsonb_build_array(jsonb_build_object('account_id', v_ob, 'debit', v_adv),
                          jsonb_build_object('account_id', v_debtor, 'property_id', p_property, 'credit', v_adv)));
    ELSE
      v_entry := NULL;
    END IF;
    INSERT INTO payments (society_id, property_id, receipt_no, payment_date, amount, mode, remarks, created_by, status, journal_entry_id)
    VALUES (p_society, p_property, 'OB/' || v_label || '/A' || lpad(next_number(p_society, 'OPENING', v_fy)::text, 4, '0'), p_date, v_adv,
            'ADJUSTMENT', 'Opening advance', p_user, 'VERIFIED', v_entry)
    RETURNING id INTO v_id;
  END IF;
  PERFORM allocate_open(p_society, p_property);
  RETURN v_id;
END $$;

-- Posts an imported voucher (e.g. from Tally) with its external id; returns null when that id was already imported.
CREATE OR REPLACE FUNCTION post_external(p_society bigint, p_date date, p_voucher text, p_narration text, p_reference text, p_party text,
                                         p_external text, p_source text, p_user bigint, p_lines jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_fy bigint; v_entry bigint; v_d numeric; v_c numeric;
BEGIN
  PERFORM assert_society(p_society);
  IF p_external IS NOT NULL AND EXISTS (SELECT 1 FROM journal_entries WHERE society_id = p_society AND external_id = p_external) THEN RETURN NULL; END IF;
  v_fy := ensure_fy(p_society, p_date);
  IF (SELECT is_closed FROM financial_years WHERE society_id = p_society AND id = v_fy) THEN RAISE EXCEPTION 'Financial year for % is closed', p_date; END IF;
  INSERT INTO journal_entries (society_id, financial_year_id, entry_no, entry_date, voucher_type, narration, source_type, created_by, reference, party, external_id)
  VALUES (p_society, v_fy, next_number(p_society, 'JE-' || p_voucher, v_fy), p_date, p_voucher, p_narration, p_source, p_user,
          nullif(trim(p_reference), ''), nullif(trim(p_party), ''), p_external)
  RETURNING id INTO v_entry;
  INSERT INTO journal_lines (society_id, entry_id, account_id, property_id, debit, credit, narration)
  SELECT p_society, v_entry, x.account_id, x.property_id, round(coalesce(x.debit,0), 2), round(coalesce(x.credit,0), 2), x.narration
  FROM jsonb_to_recordset(p_lines) AS x(account_id bigint, property_id bigint, debit numeric, credit numeric, narration text)
  WHERE coalesce(x.debit,0) > 0 OR coalesce(x.credit,0) > 0;
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0) INTO v_d, v_c FROM journal_lines WHERE society_id = p_society AND entry_id = v_entry;
  IF v_d <> v_c OR v_d = 0 THEN RAISE EXCEPTION 'Voucher % does not balance (debit %, credit %)', coalesce(p_reference, ''), v_d, v_c; END IF;
  RETURN v_entry;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO society_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO society_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
