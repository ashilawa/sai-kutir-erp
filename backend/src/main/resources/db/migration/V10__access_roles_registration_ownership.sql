-- V10: access roles (Super admin / Admin), committee designations, self-registration + family access requests
-- approved by the society, mobile login, bill-to name for units whose owner is not a member, society logo.

-- ------------------------------------------------------------------ roles
ALTER TABLE society_users DROP CONSTRAINT society_users_role_check;
ALTER TABLE society_users ADD CONSTRAINT society_users_role_check
  CHECK (role IN ('SUPER_ADMIN','ADMIN','CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT','AUDITOR','MEMBER'));
-- Committee post shown on screens and bills (Chairman, Secretary ...); independent of the access role.
ALTER TABLE society_users ADD COLUMN designation text;

-- The first committee user of every existing society becomes its Super admin, keeping the old role as designation.
UPDATE society_users su
   SET designation = initcap(su.role), role = 'SUPER_ADMIN'
 WHERE su.id IN (SELECT DISTINCT ON (society_id) id FROM society_users
                 WHERE role <> 'MEMBER' AND is_active ORDER BY society_id, id);
UPDATE society_users SET designation = initcap(role)
 WHERE designation IS NULL AND role IN ('CHAIRMAN','SECRETARY','TREASURER');

-- ------------------------------------------------------------------ users can sign in with their mobile number
UPDATE users SET phone = right(regexp_replace(phone, '\D', '', 'g'), 10) WHERE phone IS NOT NULL;
UPDATE users SET phone = NULL WHERE phone = '' OR length(phone) <> 10;
CREATE UNIQUE INDEX users_phone_uq ON users (phone) WHERE phone IS NOT NULL;

-- ------------------------------------------------------------------ units
-- When the owner is not (yet) a society member - e.g. unsold flats held by the builder - bills go to this name.
ALTER TABLE properties ADD COLUMN bill_to_name text;
-- Name printed on a bill once ownership has changed, so old bills keep showing the previous owner.
ALTER TABLE bills ADD COLUMN billed_to text;

-- ------------------------------------------------------------------ society logo (small image, served publicly)
ALTER TABLE societies ADD COLUMN logo_data bytea;
ALTER TABLE societies ADD COLUMN logo_type text;
ALTER TABLE societies ADD COLUMN logo_updated_at timestamptz;

-- ------------------------------------------------------------------ access requests
-- OWNER_SIGNUP: an owner / co-owner registers on the portal (the login already exists, inactive for the society).
-- FAMILY:       an owner asks for a family member to get view access to their unit.
CREATE TABLE access_requests (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id    bigint NOT NULL REFERENCES societies(id),
  kind          text NOT NULL CHECK (kind IN ('OWNER_SIGNUP','FAMILY')),
  property_id   bigint,
  unit_text     text,
  full_name     text NOT NULL,
  phone         text NOT NULL,
  email         text NOT NULL,
  relation      text NOT NULL CHECK (relation IN ('OWNER','CO_OWNER','FAMILY')),
  user_id       bigint REFERENCES users(id),            -- the login that will get access
  requested_by  bigint REFERENCES users(id),            -- owner who asked (FAMILY)
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
  note          text,
  decided_by    bigint REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id),
  UNIQUE (society_id, id)
);
CREATE INDEX access_requests_status_idx ON access_requests (society_id, status, created_at DESC);
ALTER TABLE access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON access_requests USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());

-- A user's own pending requests are shown at sign-in, before any society is selected (no tenant context yet).
CREATE OR REPLACE FUNCTION my_access_requests(p_user bigint)
RETURNS TABLE (id bigint, society_id bigint, society_name text, unit_text text, relation text, status text, note text, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT r.id, r.society_id, s.name, coalesce(coalesce(p.wing || '-', '') || p.unit_no, r.unit_text), r.relation, r.status, r.note, r.created_at
  FROM access_requests r JOIN societies s ON s.id = r.society_id
  LEFT JOIN properties p ON p.society_id = r.society_id AND p.id = r.property_id
  WHERE r.user_id = p_user AND r.kind = 'OWNER_SIGNUP' AND r.created_at > now() - interval '180 days'
  ORDER BY r.created_at DESC
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON access_requests TO society_app;
GRANT EXECUTE ON FUNCTION my_access_requests(bigint) TO society_app;
