-- =====================================================================================================
-- V16: shared notification service (email / SMS outbox), OTP sign-in, per-society login methods,
--      account lock-out + token revocation, and configurable approval rules (maker / checker).
-- No society-specific data in this file.
-- =====================================================================================================

-- ------------------------------------------------------------------ per-society switches (platform-controlled)
-- Kept on `societies` (not society_settings) because they are read before sign-in, when there is no tenant yet.
ALTER TABLE societies
  ADD COLUMN login_password     boolean NOT NULL DEFAULT true,   -- user id + password (default)
  ADD COLUMN login_email_otp    boolean NOT NULL DEFAULT false,  -- one-time code sent by e-mail
  ADD COLUMN login_sms_otp      boolean NOT NULL DEFAULT false,  -- one-time code sent by SMS
  ADD COLUMN self_registration  boolean NOT NULL DEFAULT true,   -- residents may request access from the sign-in page
  ADD COLUMN sms_enabled        boolean NOT NULL DEFAULT false,  -- bill / reminder alerts by SMS (costs money)
  ADD CONSTRAINT societies_login_method_ck CHECK (login_password OR login_email_otp OR login_sms_otp);

-- ------------------------------------------------------------------ account security
ALTER TABLE users
  ADD COLUMN failed_logins        int NOT NULL DEFAULT 0,
  ADD COLUMN locked_until         timestamptz,
  ADD COLUMN token_version        int NOT NULL DEFAULT 0,          -- bump to sign the user out everywhere
  ADD COLUMN email_verified_at    timestamptz,
  ADD COLUMN phone_verified_at    timestamptz,
  ADD COLUMN password_changed_at  timestamptz;

CREATE INDEX IF NOT EXISTS users_phone_idx ON users (phone);

-- ------------------------------------------------------------------ one-time codes
-- Platform-level (a user may belong to several societies). Only a keyed hash of the code is stored.
CREATE TABLE otp_challenges (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purpose       text NOT NULL CHECK (purpose IN ('LOGIN','REGISTER','RESET')),
  channel       text NOT NULL CHECK (channel IN ('EMAIL','SMS')),
  destination   text NOT NULL,                       -- normalised e-mail or 10-digit mobile
  user_id       bigint REFERENCES users(id),
  code_hash     text NOT NULL,
  attempts      int NOT NULL DEFAULT 0,
  max_attempts  int NOT NULL DEFAULT 5,
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  request_ip    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenges_dest_idx ON otp_challenges (destination, purpose, created_at DESC);

-- ------------------------------------------------------------------ notification outbox
-- Every e-mail / SMS (OTP, bill, reminder, notice, account) is written here first and sent by a background
-- worker with retries. society_id is NULL for platform messages (OTP, account e-mails).
CREATE TABLE notification_outbox (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id       bigint REFERENCES societies(id),
  channel          text NOT NULL CHECK (channel IN ('EMAIL','SMS')),
  category         text NOT NULL CHECK (category IN ('OTP','BILL','REMINDER','NOTICE','ACCOUNT','APPROVAL','OTHER')),
  recipient        text NOT NULL,
  subject          text,
  body             text NOT NULL,
  ref_type         text,
  ref_id           bigint,
  status           text NOT NULL DEFAULT 'QUEUED'
                   CHECK (status IN ('QUEUED','SENDING','SENT','FAILED','NOT_CONFIGURED','CANCELLED')),
  attempts         int NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  provider         text,
  provider_ref     text,
  created_by       bigint REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);
CREATE INDEX notification_outbox_due_idx ON notification_outbox (next_attempt_at) WHERE status = 'QUEUED';
CREATE INDEX notification_outbox_society_idx ON notification_outbox (society_id, created_at DESC);
CREATE INDEX notification_outbox_ref_idx ON notification_outbox (society_id, ref_type, ref_id);

-- A society sees only its own messages. The background worker (no tenant) sets app.notify_worker = on for its
-- own transaction. Platform messages (society_id NULL, e.g. OTPs) are never readable from a society session.
ALTER TABLE notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_insert ON notification_outbox FOR INSERT
  WITH CHECK (society_id IS NULL OR society_id = current_society_id());
CREATE POLICY outbox_read ON notification_outbox FOR SELECT
  USING (society_id = current_society_id() OR current_setting('app.notify_worker', true) = 'on');
CREATE POLICY outbox_update ON notification_outbox FOR UPDATE
  USING (society_id = current_society_id() OR current_setting('app.notify_worker', true) = 'on');

-- ------------------------------------------------------------------ approval rules
-- Who may approve what, whether the maker may also approve (maker / checker), and how many approvals are needed.
-- When a society has no row for an action, the application uses its built-in default.
CREATE TABLE approval_policies (
  society_id          bigint NOT NULL REFERENCES societies(id),
  action              text NOT NULL CHECK (action IN ('ACCESS_OWNER','ACCESS_FAMILY','EXPENSE','ADJUSTMENT')),
  approver_roles      text[] NOT NULL,
  maker_checker       boolean NOT NULL DEFAULT false,   -- the person who created it cannot approve it
  approvals_required  int NOT NULL DEFAULT 1 CHECK (approvals_required BETWEEN 1 AND 3),
  threshold_amount    numeric(14,2),                    -- extra approvals only above this amount (NULL = always)
  updated_by          bigint REFERENCES users(id),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (society_id, action)
);
ALTER TABLE approval_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON approval_policies USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());

-- One row per approver per item; the item is finalised when enough distinct approvers have signed.
CREATE TABLE approval_votes (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  society_id   bigint NOT NULL REFERENCES societies(id),
  entity_type  text NOT NULL,
  entity_id    bigint NOT NULL,
  user_id      bigint NOT NULL REFERENCES users(id),
  role         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (society_id, entity_type, entity_id, user_id)
);
ALTER TABLE approval_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_votes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON approval_votes USING (society_id = current_society_id()) WITH CHECK (society_id = current_society_id());

-- Self-registered residents may now ask for Family access too; record whether their e-mail was verified.
ALTER TABLE access_requests ADD COLUMN email_verified boolean NOT NULL DEFAULT false;

GRANT SELECT, INSERT, UPDATE, DELETE ON otp_challenges, notification_outbox, approval_policies, approval_votes TO society_app;

-- Reminders are now queued through the outbox.
ALTER TABLE payment_reminders DROP CONSTRAINT IF EXISTS payment_reminders_email_status_check;
ALTER TABLE payment_reminders ADD CONSTRAINT payment_reminders_email_status_check
  CHECK (email_status IN ('QUEUED','SENT','FAILED','NOT_CONFIGURED','NO_EMAIL'));
