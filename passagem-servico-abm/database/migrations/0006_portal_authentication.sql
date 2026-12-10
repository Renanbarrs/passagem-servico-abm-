CREATE TABLE portal_auth_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  role text NOT NULL DEFAULT 'viewer'
    CHECK (role IN ('portal_admin', 'scale_manager', 'viewer')),
  banned boolean NOT NULL DEFAULT false,
  "banReason" text,
  "banExpires" timestamptz
);

CREATE UNIQUE INDEX portal_auth_users_email_ci_unique
  ON portal_auth_users (lower(email));

CREATE TABLE portal_auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expires_at timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ip_address text,
  user_agent text,
  user_id uuid NOT NULL
    REFERENCES portal_auth_users (id) ON DELETE CASCADE,
  "impersonatedBy" text
);

CREATE INDEX portal_auth_sessions_user_id_idx
  ON portal_auth_sessions (user_id);

CREATE TABLE portal_auth_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id uuid NOT NULL
    REFERENCES portal_auth_users (id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX portal_auth_accounts_user_id_idx
  ON portal_auth_accounts (user_id);

CREATE TABLE portal_auth_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX portal_auth_verifications_identifier_idx
  ON portal_auth_verifications (identifier);

CREATE TABLE portal_auth_rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  count integer NOT NULL,
  "lastRequest" bigint NOT NULL
);

CREATE TABLE portal_account_personnel_links (
  user_id uuid PRIMARY KEY
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  personnel_id uuid NOT NULL
    REFERENCES personnel (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX portal_account_personnel_links_personnel_idx
  ON portal_account_personnel_links (personnel_id);

ALTER TABLE duty_roster_draft_events
  ADD COLUMN actor_label text;

ALTER TABLE duty_roster_draft_events
  DROP CONSTRAINT duty_roster_draft_event_actor_check,
  ADD CONSTRAINT duty_roster_draft_event_actor_check
    CHECK (
      (
        actor_kind = 'development_local'
        AND actor_id IS NULL
        AND actor_label IS NULL
      )
      OR
      (
        actor_kind = 'authenticated'
        AND actor_id IS NOT NULL
        AND actor_label IS NOT NULL
      )
    ),
  ADD CONSTRAINT duty_roster_draft_event_actor_fk
    FOREIGN KEY (actor_id)
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT;
