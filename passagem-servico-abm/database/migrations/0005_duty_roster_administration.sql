ALTER TABLE duty_roster_drafts
  DROP CONSTRAINT duty_roster_drafts_administrative_status_check,
  ADD COLUMN draft_version integer NOT NULL DEFAULT 1
    CHECK (draft_version >= 1),
  ADD COLUMN result_version smallint NOT NULL DEFAULT 1
    CHECK (result_version >= 1),
  ADD COLUMN supersedes_draft_id uuid
    REFERENCES duty_roster_drafts (id) ON DELETE RESTRICT,
  ADD COLUMN administrative_updated_at timestamptz,
  ADD COLUMN generation_context jsonb,
  ADD COLUMN uses_empty_history boolean NOT NULL DEFAULT true;

ALTER TABLE duty_roster_drafts
  ADD CONSTRAINT duty_roster_drafts_administrative_status_check
    CHECK (administrative_status IN (
      'draft',
      'in_review',
      'awaiting_approval',
      'archived'
    ));

ALTER TABLE duty_roster_drafts
  ADD CONSTRAINT duty_roster_draft_version_parent_check
    CHECK (
      (result_version = 1 AND supersedes_draft_id IS NULL)
      OR (result_version > 1 AND supersedes_draft_id IS NOT NULL)
    ),
  ADD CONSTRAINT duty_roster_draft_version_unique
    UNIQUE (supersedes_draft_id, result_version);

UPDATE duty_roster_drafts
SET
  administrative_updated_at = saved_at,
  generation_context = jsonb_build_object(
    'schemaVersion', 1,
    'kind', result_kind,
    'sourceJobId', source_job_id,
    'mode', generation_mode,
    'startDate', period_start::text,
    'endDate', period_end::text,
    'generatedAt', generated_at,
    'contractVersion', contract_version,
    'usesEmptyHistory', true,
    'historySource', 'empty_experimental'
  );

ALTER TABLE duty_roster_drafts
  ALTER COLUMN administrative_updated_at SET NOT NULL,
  ALTER COLUMN administrative_updated_at SET DEFAULT now(),
  ALTER COLUMN generation_context SET NOT NULL;

CREATE TABLE duty_roster_draft_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL
    REFERENCES duty_roster_drafts (id) ON DELETE RESTRICT,
  event_type text NOT NULL
    CHECK (event_type = 'status_transition'),
  previous_status text NOT NULL
    CHECK (previous_status IN (
      'draft',
      'in_review',
      'awaiting_approval',
      'archived'
    )),
  new_status text NOT NULL
    CHECK (new_status IN (
      'draft',
      'in_review',
      'awaiting_approval',
      'archived'
    )),
  expected_version integer NOT NULL CHECK (expected_version >= 1),
  resulting_version integer NOT NULL
    CHECK (resulting_version = expected_version + 1),
  idempotency_key uuid NOT NULL,
  observation text
    CHECK (observation IS NULL OR length(observation) <= 1000),
  actor_kind text NOT NULL
    CHECK (actor_kind IN ('development_local', 'authenticated')),
  actor_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT duty_roster_draft_event_transition_check
    CHECK (previous_status <> new_status),
  CONSTRAINT duty_roster_draft_event_actor_check
    CHECK (
      (actor_kind = 'development_local' AND actor_id IS NULL)
      OR (actor_kind = 'authenticated' AND actor_id IS NOT NULL)
    ),
  CONSTRAINT duty_roster_draft_event_idempotency_unique
    UNIQUE (draft_id, idempotency_key)
);

CREATE INDEX duty_roster_draft_events_history_idx
  ON duty_roster_draft_events (draft_id, occurred_at, id);

CREATE FUNCTION protect_duty_roster_draft_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Rascunhos salvos não podem ser apagados.'
      USING ERRCODE = '55000';
  END IF;

  IF ROW(
    NEW.source_job_id,
    NEW.result_kind,
    NEW.period_start,
    NEW.period_end,
    NEW.generation_status,
    NEW.mathematical_status,
    NEW.generation_mode,
    NEW.generated_at,
    NEW.saved_at,
    NEW.last_certified_phase,
    NEW.contract_version,
    NEW.is_fictitious,
    NEW.period_count,
    NEW.result_payload,
    NEW.result_version,
    NEW.supersedes_draft_id,
    NEW.generation_context,
    NEW.uses_empty_history
  ) IS DISTINCT FROM ROW(
    OLD.source_job_id,
    OLD.result_kind,
    OLD.period_start,
    OLD.period_end,
    OLD.generation_status,
    OLD.mathematical_status,
    OLD.generation_mode,
    OLD.generated_at,
    OLD.saved_at,
    OLD.last_certified_phase,
    OLD.contract_version,
    OLD.is_fictitious,
    OLD.period_count,
    OLD.result_payload,
    OLD.result_version,
    OLD.supersedes_draft_id,
    OLD.generation_context,
    OLD.uses_empty_history
  ) THEN
    RAISE EXCEPTION 'O snapshot original da geração é imutável.'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER duty_roster_draft_snapshot_immutable
  BEFORE UPDATE OR DELETE ON duty_roster_drafts
  FOR EACH ROW EXECUTE FUNCTION protect_duty_roster_draft_snapshot();

CREATE FUNCTION protect_duty_roster_assignment_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'As designações originais do rascunho são imutáveis.'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER duty_roster_assignment_snapshot_immutable
  BEFORE UPDATE OR DELETE ON duty_roster_draft_assignments
  FOR EACH ROW EXECUTE FUNCTION protect_duty_roster_assignment_snapshot();

CREATE FUNCTION protect_duty_roster_draft_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Os eventos administrativos são imutáveis.'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER duty_roster_draft_event_immutable
  BEFORE UPDATE OR DELETE ON duty_roster_draft_events
  FOR EACH ROW EXECUTE FUNCTION protect_duty_roster_draft_event();
