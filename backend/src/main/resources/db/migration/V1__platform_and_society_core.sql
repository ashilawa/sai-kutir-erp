-- V1: platform-level tables and society core.
-- Every society-owned table carries society_id and composite UNIQUE (society_id, id)
-- so child tables can use composite foreign keys that cannot cross societies.

-- Application role used at runtime (NOT a superuser, NOT the table owner => RLS applies).
-- The login/password is created by infrastructure/postgres/init-roles.sh.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'society_app') THEN
    CREATE ROLE society_app NOLOGIN;
  END IF;
END $$;

-- ---------------------------------------------------------------- platform
CREATE TABLE subscription_plans (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code            text NOT NULL UNIQUE,
  name            text NOT NULL,
  max_properties  int,
  max_users       int,
  storage_mb      int,
  price_monthly   numeric(10,2) NOT NULL DEFAULT 0,
  features        jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active       boolean NOT NULL DEFAULT true
);

CREATE TABLE societies (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name             text NOT NULL,
  registration_no  text,
  address          text,
  city             text,
  state            text,
  pincode          text,
  email            text,
  phone            text,
  status           text NOT NULL DEFAULT 'ACTIVE'
                   CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','CLOSED')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE society_subscriptions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  plan_id     bigint NOT NULL REFERENCES subscription_plans(id),
  starts_on   date NOT NULL,
  ends_on     date,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('TRIAL','ACTIVE','EXPIRED','CANCELLED')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- One login identity for everyone; platform admins have is_platform_admin = true.
CREATE TABLE users (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email              text NOT NULL,
  password_hash      text NOT NULL,
  full_name          text NOT NULL,
  phone              text,
  is_platform_admin  boolean NOT NULL DEFAULT false,
  is_active          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_login_at      timestamptz
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

-- A user can belong to many societies with a different role in each.
CREATE TABLE society_users (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  user_id     bigint NOT NULL REFERENCES users(id),
  role        text NOT NULL CHECK (role IN ('CHAIRMAN','SECRETARY','TREASURER','ACCOUNTANT','AUDITOR','MEMBER')),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, user_id)
);
CREATE INDEX society_users_user_idx ON society_users (user_id);

-- ------------------------------------------------------------ society core
CREATE TABLE society_settings (
  society_id              bigint PRIMARY KEY REFERENCES societies(id),
  gst_registered          boolean NOT NULL DEFAULT false,
  gstin                   text,
  state_code              text,
  gst_monthly_threshold   numeric(12,2) NOT NULL DEFAULT 7500,   -- per member per month
  fy_start_month          smallint NOT NULL DEFAULT 4 CHECK (fy_start_month BETWEEN 1 AND 12),
  bill_prefix             text NOT NULL DEFAULT 'B',
  receipt_prefix          text NOT NULL DEFAULT 'R',
  due_days                int  NOT NULL DEFAULT 15,
  interest_rate_pct       numeric(5,2) NOT NULL DEFAULT 0,       -- annual simple interest on arrears
  grace_days              int  NOT NULL DEFAULT 0,
  upi_vpa                 text
);

CREATE TABLE financial_years (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  label       text NOT NULL,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  is_closed   boolean NOT NULL DEFAULT false,
  CHECK (end_date > start_date),
  UNIQUE (society_id, id),
  UNIQUE (society_id, label)
);

CREATE TABLE properties (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id     bigint NOT NULL REFERENCES societies(id),
  unit_no        text NOT NULL,
  wing           text,
  floor          int,
  property_type  text NOT NULL CHECK (property_type IN ('FLAT','SHOP','OFFICE','HALL')),
  area_sqft      numeric(10,2) NOT NULL DEFAULT 0 CHECK (area_sqft >= 0),
  occupancy      text CHECK (occupancy IN ('OWNER_OCCUPIED','TENANTED','VACANT')),
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id)
);
CREATE UNIQUE INDEX properties_unit_uq ON properties (society_id, coalesce(wing,''), unit_no);

CREATE TABLE members (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id  bigint NOT NULL REFERENCES societies(id),
  user_id     bigint REFERENCES users(id),        -- set when the member has a login
  full_name   text NOT NULL,
  phone       text,
  email       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, id)
);
CREATE INDEX members_user_idx ON members (society_id, user_id);

CREATE TABLE property_members (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id   bigint NOT NULL,
  property_id  bigint NOT NULL,
  member_id    bigint NOT NULL,
  relation     text NOT NULL CHECK (relation IN ('OWNER','CO_OWNER','TENANT','FAMILY')),
  is_primary   boolean NOT NULL DEFAULT false,
  from_date    date,
  to_date      date,
  FOREIGN KEY (society_id, property_id) REFERENCES properties (society_id, id),
  FOREIGN KEY (society_id, member_id)   REFERENCES members (society_id, id),
  UNIQUE (society_id, id)
);
CREATE INDEX property_members_property_idx ON property_members (society_id, property_id);
CREATE INDEX property_members_member_idx   ON property_members (society_id, member_id);
