-- V5: default settings, financial year, chart of accounts and charge heads for a new society.
-- SECURITY DEFINER because the platform admin creates the society before a society session exists.
-- It switches the tenant context for the duration of the call and restores it afterwards.

CREATE FUNCTION seed_society_defaults(p_society bigint, p_fy_start date)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prev  text := current_setting('app.current_society_id', true);
  v_fy_end date := (p_fy_start + interval '1 year' - interval '1 day')::date;
  v_label text := extract(year FROM p_fy_start)::int || '-' || lpad(((extract(year FROM p_fy_start)::int + 1) % 100)::text, 2, '0');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM societies WHERE id = p_society) THEN
    RAISE EXCEPTION 'Society % does not exist', p_society;
  END IF;
  PERFORM set_config('app.current_society_id', p_society::text, true);

  IF EXISTS (SELECT 1 FROM accounts WHERE society_id = p_society) THEN
    RAISE EXCEPTION 'Society % is already initialised', p_society;
  END IF;

  INSERT INTO society_settings (society_id) VALUES (p_society);
  INSERT INTO financial_years (society_id, label, start_date, end_date)
  VALUES (p_society, v_label, p_fy_start, v_fy_end);

  INSERT INTO accounts (society_id, code, name, account_type, tally_group, is_system) VALUES
    (p_society, '1000', 'Cash in Hand',               'ASSET',     'Cash-in-Hand',      true),
    (p_society, '1100', 'Bank Accounts',              'ASSET',     'Bank Accounts',     true),
    (p_society, '1200', 'Maintenance Receivable',     'ASSET',     'Sundry Debtors',    true),
    (p_society, '1300', 'GST Input Credit',           'ASSET',     'Duties & Taxes',    true),
    (p_society, '2000', 'Sundry Creditors',           'LIABILITY', 'Sundry Creditors',  true),
    (p_society, '2100', 'CGST Payable',               'LIABILITY', 'Duties & Taxes',    true),
    (p_society, '2110', 'SGST Payable',               'LIABILITY', 'Duties & Taxes',    true),
    (p_society, '2120', 'IGST Payable',               'LIABILITY', 'Duties & Taxes',    true),
    (p_society, '2300', 'Sinking Fund',               'LIABILITY', 'Reserves & Surplus',true),
    (p_society, '2310', 'Repair Fund',                'LIABILITY', 'Reserves & Surplus',true),
    (p_society, '3000', 'Reserve Fund / Surplus',     'EQUITY',    'Reserves & Surplus',true),
    (p_society, '4000', 'Maintenance Charges',        'INCOME',    'Indirect Incomes',  true),
    (p_society, '4100', 'Parking Charges',            'INCOME',    'Indirect Incomes',  true),
    (p_society, '4200', 'Non-Occupancy Charges',      'INCOME',    'Indirect Incomes',  true),
    (p_society, '4300', 'Interest on Arrears',        'INCOME',    'Indirect Incomes',  true),
    (p_society, '4400', 'Hall Rent',                  'INCOME',    'Indirect Incomes',  true),
    (p_society, '4500', 'Other Income',               'INCOME',    'Indirect Incomes',  true),
    (p_society, '5000', 'Electricity Charges',        'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5010', 'Water Charges',              'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5020', 'Security Charges',           'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5030', 'Housekeeping',               'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5040', 'Lift Maintenance',           'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5050', 'Repairs & Maintenance',      'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5060', 'Insurance',                  'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5070', 'Audit & Professional Fees',  'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5080', 'Office & Administration',    'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5090', 'Bank Charges',               'EXPENSE',   'Indirect Expenses', true),
    (p_society, '5999', 'Miscellaneous Expenses',     'EXPENSE',   'Indirect Expenses', true);

  INSERT INTO charge_heads (society_id, code, name, calc_type, income_account_id, sort_order)
  SELECT p_society, v.code, v.name, 'FIXED', a.id, v.ord
  FROM (VALUES ('MAINT','Maintenance Charges','4000',1),
               ('PARKING','Parking Charges','4100',2),
               ('NONOCC','Non-Occupancy Charges','4200',3),
               ('SINKING','Sinking Fund','2300',4),
               ('REPAIR','Repair Fund','2310',5)) AS v(code, name, acct, ord)
  JOIN accounts a ON a.society_id = p_society AND a.code = v.acct;

  PERFORM set_config('app.current_society_id', coalesce(v_prev, ''), true);
  RETURN p_society;
END $$;
