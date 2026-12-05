-- V4: Row-Level Security — database-level tenant isolation.
-- The application sets  app.current_society_id  on every connection it borrows
-- (see TenantAwareDataSource). With no society set, no tenant row is visible.
-- Tables are FORCEd so even the table owner is subject to the policies.

CREATE FUNCTION current_society_id() RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.current_society_id', true), '')::bigint
$$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb
      ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name AND tb.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'society_id'
      AND c.table_name NOT IN ('society_users', 'society_subscriptions', 'audit_logs')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id())', t);
  END LOOP;
END $$;

-- audit_logs: a society sees only its own rows; platform-level events (society_id NULL)
-- can be written but are not readable through a society session.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_read   ON audit_logs FOR SELECT USING (society_id = current_society_id());
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (society_id IS NULL OR society_id = current_society_id());

-- Unit balance view (debit - credit on the unit's receivable sub-ledger). security_invoker keeps RLS in force.
CREATE VIEW v_property_balance WITH (security_invoker = true) AS
SELECT society_id, property_id, sum(debit - credit) AS balance
FROM journal_lines
WHERE property_id IS NOT NULL
GROUP BY society_id, property_id;

-- Runtime privileges for the application role.
GRANT USAGE ON SCHEMA public TO society_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO society_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO society_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO society_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO society_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO society_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO society_app;

INSERT INTO subscription_plans (code, name, max_properties, max_users, storage_mb, price_monthly)
VALUES ('TRIAL', 'Trial', 150, 10, 500, 0),
       ('STANDARD', 'Standard', 300, 25, 5000, 999),
       ('PREMIUM', 'Premium', NULL, NULL, 50000, 2499);
