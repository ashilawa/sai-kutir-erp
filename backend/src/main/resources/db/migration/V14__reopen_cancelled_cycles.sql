-- V14: a billing cycle whose bills are all cancelled goes back to DRAFT, so it can be regenerated (final or proforma) or deleted.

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
  -- last live bill of the cycle cancelled: reopen the cycle
  IF b.billing_cycle_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bills x WHERE x.society_id = p_society
       AND x.billing_cycle_id = b.billing_cycle_id AND x.status <> 'CANCELLED') THEN
    UPDATE billing_cycles SET status = 'DRAFT' WHERE society_id = p_society AND id = b.billing_cycle_id AND status = 'GENERATED';
  END IF;
END $$;


-- cycles already stuck with only cancelled bills
UPDATE billing_cycles c SET status = 'DRAFT'
WHERE c.status = 'GENERATED' AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.society_id = c.society_id AND b.billing_cycle_id = c.id AND b.status <> 'CANCELLED');

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
