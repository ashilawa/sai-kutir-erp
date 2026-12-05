-- Functional test of the accounting engine and tenant isolation.
-- Run as society_app against a freshly migrated scratch database:
--   psql -U society_app -d scratch -v ON_ERROR_STOP=1 -f engine_test.sql
-- (Needs one platform-level user and two societies; created below via owner-less inserts,
--  so run the "setup" block first as the owner: see README in docs/database-design.md)
\set ON_ERROR_STOP on
\pset pager off

-- Society A context
SELECT set_config('app.current_society_id', :'sid_a', false);

INSERT INTO properties (society_id, unit_no, wing, floor, property_type, area_sqft)
VALUES (:sid_a, '101', 'A', 1, 'FLAT', 800), (:sid_a, '102', 'A', 1, 'FLAT', 600), (:sid_a, 'S1', NULL, 0, 'SHOP', 1500);

SELECT code FROM accounts WHERE society_id = :sid_a AND property_id IS NOT NULL ORDER BY code;

-- Rates: maintenance Rs 3.5/sqft (flats), Rs 6/sqft (shops); parking fixed 200 for flat 101 only
UPDATE charge_heads SET calc_type='PER_SQFT', gst_applicable=true, gst_rate=18, hsn_sac='9995'
 WHERE society_id=:sid_a AND code='MAINT';
INSERT INTO charge_rates (society_id, charge_head_id, rate)
 SELECT :sid_a, id, 3.5 FROM charge_heads WHERE society_id=:sid_a AND code='MAINT';
INSERT INTO charge_rates (society_id, charge_head_id, property_type, rate)
 SELECT :sid_a, id, 'SHOP', 6 FROM charge_heads WHERE society_id=:sid_a AND code='MAINT';
INSERT INTO charge_rates (society_id, charge_head_id, property_id, rate)
 SELECT :sid_a, ch.id, p.id, 200 FROM charge_heads ch, properties p
 WHERE ch.society_id=:sid_a AND ch.code='PARKING' AND p.society_id=:sid_a AND p.unit_no='101';
UPDATE society_settings SET gst_registered=true, gst_monthly_threshold=5000 WHERE society_id=:sid_a;

INSERT INTO accounts (society_id, code, name, account_type, parent_id, tally_group)
 SELECT :sid_a, '1101', 'SBI Current A/c', 'ASSET', id, 'Bank Accounts' FROM accounts WHERE society_id=:sid_a AND code='1100';
INSERT INTO bank_accounts (society_id, display_name, ledger_account_id, is_default, upi_vpa)
 SELECT :sid_a, 'SBI Current', id, true, 'society@sbi' FROM accounts WHERE society_id=:sid_a AND code='1101';

INSERT INTO billing_cycles (society_id, financial_year_id, name, frequency, period_start, period_end, bill_date, due_date)
 SELECT :sid_a, id, 'Apr 2026', 'MONTHLY', '2026-04-01', '2026-04-30', '2026-04-01', '2026-04-15'
 FROM financial_years WHERE society_id=:sid_a;

SELECT 'bills generated' AS step, generate_cycle_bills(:sid_a, c.id, NULL) AS n FROM billing_cycles c WHERE society_id=:sid_a;
SELECT 're-run generates' AS step, generate_cycle_bills(:sid_a, c.id, NULL) AS n FROM billing_cycles c WHERE society_id=:sid_a;
SELECT b.bill_no, p.unit_no, b.subtotal, b.cgst, b.sgst, b.total, b.status
  FROM bills b JOIN properties p ON p.id=b.property_id AND p.society_id=b.society_id ORDER BY b.bill_no;

-- Payments: partial UPI for 101, then cash overpayment for 102 (advance)
SELECT record_payment(:sid_a, p.id, '2026-04-05', 1000, 'UPI', 'UTR123', NULL, NULL, NULL) AS pay1
  FROM properties p WHERE society_id=:sid_a AND unit_no='101';
SELECT record_payment(:sid_a, p.id, '2026-04-06', 5000, 'CASH', NULL, NULL, NULL, NULL) AS pay2
  FROM properties p WHERE society_id=:sid_a AND unit_no='102';
SELECT p.unit_no, b.total, b.paid_amount, b.status FROM bills b JOIN properties p ON p.id=b.property_id AND p.society_id=b.society_id ORDER BY 1;

-- Ad hoc bill on 102 should be settled from the advance automatically
SELECT create_adhoc_bill(:sid_a, p.id, '2026-04-10', '2026-04-25',
   jsonb_build_array(jsonb_build_object('description','Plumbing repair','amount',1500,
     'income_account_id',(SELECT id FROM accounts WHERE society_id=:sid_a AND code='4500'))), NULL, 'test')
 FROM properties p WHERE society_id=:sid_a AND unit_no='102';
SELECT p.unit_no, b.bill_no, b.total, b.paid_amount, b.status FROM bills b JOIN properties p ON p.id=b.property_id AND p.society_id=b.society_id ORDER BY b.bill_no;

-- Expense flow
INSERT INTO vendors (society_id, name, category) VALUES (:sid_a, 'MSEDCL', 'Utility');
INSERT INTO expenses (society_id, vendor_id, expense_account_id, expense_date, description, amount, cgst, sgst, total)
 SELECT :sid_a, v.id, a.id, '2026-04-12', 'April electricity', 10000, 0, 0, 10000
 FROM vendors v, accounts a WHERE v.society_id=:sid_a AND a.society_id=:sid_a AND a.code='5000';
SELECT approve_expense(:sid_a, id, NULL) FROM expenses WHERE society_id=:sid_a;
SELECT pay_expense(:sid_a, id, '2026-04-13', 'CASH', NULL, NULL, NULL) FROM expenses WHERE society_id=:sid_a;

-- Trial balance must balance
SELECT code, name, debit, credit FROM trial_balance(:sid_a, '2026-04-01', '2027-03-31');
SELECT sum(debit) AS total_debit, sum(credit) AS total_credit FROM trial_balance(:sid_a, '2026-04-01', '2027-03-31');
SELECT p.unit_no, v.balance FROM v_property_balance v JOIN properties p ON p.id=v.property_id AND p.society_id=v.society_id ORDER BY 1;

-- ---------------------------------------------------------- isolation checks
\echo '--- isolation: society B context must see nothing of A'
SELECT set_config('app.current_society_id', :'sid_b', false);
SELECT count(*) AS b_sees_properties FROM properties;
SELECT count(*) AS b_sees_bills FROM bills;
SELECT count(*) AS b_sees_journal_lines FROM journal_lines;
\set ON_ERROR_STOP off
\echo '--- expect ERROR: insert into A while in B'
INSERT INTO properties (society_id, unit_no, property_type) VALUES (:sid_a, 'X1', 'FLAT');
\echo '--- expect ERROR: B bill pointing at A property (composite FK / RLS)'
INSERT INTO bills (society_id, property_id, bill_no, bill_date, due_date)
  SELECT :sid_b, id, 'HACK', current_date, current_date FROM (SELECT 1 AS id) x;
\echo '--- expect ERROR: journal immutable'
SELECT set_config('app.current_society_id', :'sid_a', false);
UPDATE journal_lines SET debit = 1;
DELETE FROM journal_entries;
\echo '--- expect ERROR: unbalanced journal'
SELECT post_journal(:sid_a, '2026-04-20', 'JOURNAL', 'bad', NULL, NULL, NULL,
  jsonb_build_array(jsonb_build_object('account_id',(SELECT id FROM accounts WHERE society_id=:sid_a AND code='1000'),'debit',50)));
\echo '--- expect ERROR: society mismatch'
SELECT generate_cycle_bills(:sid_b, 1, NULL);
\echo '--- no context => nothing visible'
SELECT set_config('app.current_society_id', '', false);
SELECT count(*) AS no_ctx_properties FROM properties;
