DO $$
BEGIN
  IF EXISTS (
    SELECT personnel_id
    FROM portal_account_personnel_links
    GROUP BY personnel_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Há militares vinculados a mais de uma conta; revise os vínculos antes da migração.';
  END IF;
END;
$$;

ALTER TABLE portal_auth_users
  DROP CONSTRAINT portal_auth_users_role_check;

UPDATE portal_auth_users
SET role = CASE role
  WHEN 'portal_admin' THEN 'administrator'
  WHEN 'scale_manager' THEN 'user'
  WHEN 'viewer' THEN 'user'
  ELSE role
END;

ALTER TABLE portal_auth_users
  ALTER COLUMN role SET DEFAULT 'user',
  ADD CONSTRAINT portal_auth_users_role_check
    CHECK (role IN ('administrator', 'user'));

CREATE UNIQUE INDEX portal_account_personnel_links_personnel_unique
  ON portal_account_personnel_links (personnel_id);

ALTER TABLE duty_roster_drafts
  ADD COLUMN created_by uuid
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT;

CREATE INDEX duty_roster_drafts_owner_saved_idx
  ON duty_roster_drafts (created_by, saved_at DESC, id)
  WHERE created_by IS NOT NULL;

CREATE FUNCTION protect_duty_roster_draft_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'A autoria do rascunho salvo é imutável.'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER duty_roster_draft_owner_immutable
  BEFORE UPDATE ON duty_roster_drafts
  FOR EACH ROW EXECUTE FUNCTION protect_duty_roster_draft_owner();

ALTER TABLE personnel_audit_events
  ADD COLUMN actor_kind text NOT NULL DEFAULT 'development_local',
  ADD COLUMN actor_id uuid,
  ADD COLUMN actor_personnel_id uuid,
  ADD COLUMN actor_role text;

ALTER TABLE personnel_audit_events
  ADD CONSTRAINT personnel_audit_actor_kind_check
    CHECK (actor_kind IN ('development_local', 'authenticated', 'system')),
  ADD CONSTRAINT personnel_audit_actor_context_check CHECK (
    (
      actor_kind = 'authenticated'
      AND actor_id IS NOT NULL
      AND actor_role IN ('administrator', 'user')
    )
    OR
    (
      actor_kind IN ('development_local', 'system')
      AND actor_id IS NULL
      AND actor_personnel_id IS NULL
      AND actor_role IS NULL
    )
  ),
  ADD CONSTRAINT personnel_audit_actor_user_fk
    FOREIGN KEY (actor_id)
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT personnel_audit_actor_personnel_fk
    FOREIGN KEY (actor_personnel_id)
    REFERENCES personnel (id) ON DELETE RESTRICT;

CREATE INDEX personnel_audit_actor_history_idx
  ON personnel_audit_events (actor_id, created_at DESC)
  WHERE actor_id IS NOT NULL;

CREATE TABLE portal_account_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid NOT NULL
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created', 'updated')),
  actor_kind text NOT NULL
    CHECK (actor_kind IN ('authenticated', 'system')),
  actor_id uuid
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  actor_personnel_id uuid
    REFERENCES personnel (id) ON DELETE RESTRICT,
  actor_role text CHECK (
    actor_role IS NULL OR actor_role IN ('administrator', 'user')
  ),
  actor_label text NOT NULL CHECK (length(trim(actor_label)) > 0),
  before_data jsonb,
  after_data jsonb NOT NULL
    CHECK (jsonb_typeof(after_data) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT portal_account_audit_actor_context_check CHECK (
    (
      actor_kind = 'authenticated'
      AND actor_id IS NOT NULL
      AND actor_role IS NOT NULL
    )
    OR
    (
      actor_kind = 'system'
      AND actor_id IS NULL
      AND actor_personnel_id IS NULL
      AND actor_role IS NULL
    )
  ),
  CONSTRAINT portal_account_audit_before_data_check CHECK (
    before_data IS NULL OR jsonb_typeof(before_data) = 'object'
  )
);

CREATE INDEX portal_account_audit_target_history_idx
  ON portal_account_audit_events (target_user_id, occurred_at DESC, id);

CREATE FUNCTION protect_portal_account_audit_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Os eventos de conta são imutáveis.'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER portal_account_audit_event_immutable
  BEFORE UPDATE OR DELETE ON portal_account_audit_events
  FOR EACH ROW EXECUTE FUNCTION protect_portal_account_audit_event();
