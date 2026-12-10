CREATE TABLE duty_roster_draft_experimental_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL UNIQUE
    REFERENCES duty_roster_drafts (id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  draft_version integer NOT NULL CHECK (draft_version >= 1),
  result_version smallint NOT NULL CHECK (result_version >= 1),
  generation_status text NOT NULL
    CHECK (length(trim(generation_status)) > 0),
  mathematical_status text NOT NULL
    CHECK (length(trim(mathematical_status)) > 0),
  idempotency_key uuid NOT NULL,
  justification text NOT NULL
    CHECK (length(trim(justification)) BETWEEN 10 AND 1000),
  actor_id uuid NOT NULL
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  actor_label text NOT NULL CHECK (length(trim(actor_label)) > 0),
  readiness_snapshot jsonb NOT NULL
    CHECK (jsonb_typeof(readiness_snapshot) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT duty_roster_experimental_decision_idempotency_unique
    UNIQUE (draft_id, idempotency_key)
);

CREATE INDEX duty_roster_experimental_decisions_history_idx
  ON duty_roster_draft_experimental_decisions (draft_id, occurred_at, id);

CREATE FUNCTION protect_duty_roster_experimental_decision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'As decisões experimentais são imutáveis.'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER duty_roster_experimental_decision_immutable
  BEFORE UPDATE OR DELETE ON duty_roster_draft_experimental_decisions
  FOR EACH ROW EXECUTE FUNCTION protect_duty_roster_experimental_decision();
