CREATE TABLE duty_roster_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_job_id uuid NOT NULL UNIQUE,
  result_kind text NOT NULL CHECK (result_kind IN ('scale', 'continuity')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  administrative_status text NOT NULL DEFAULT 'draft'
    CHECK (administrative_status = 'draft'),
  generation_status text NOT NULL CHECK (length(trim(generation_status)) > 0),
  mathematical_status text NOT NULL CHECK (length(trim(mathematical_status)) > 0),
  generation_mode text NOT NULL
    CHECK (generation_mode IN ('certified', 'operational_provisional')),
  generated_at timestamptz NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  last_certified_phase smallint NOT NULL
    CHECK (last_certified_phase BETWEEN 0 AND 5),
  contract_version text NOT NULL CHECK (length(trim(contract_version)) > 0),
  is_fictitious boolean NOT NULL DEFAULT true CHECK (is_fictitious),
  period_count smallint NOT NULL CHECK (period_count BETWEEN 1 AND 3),
  result_payload jsonb NOT NULL
    CHECK (jsonb_typeof(result_payload) = 'object'),
  CONSTRAINT duty_roster_draft_period_check CHECK (period_end >= period_start)
);

CREATE INDEX duty_roster_drafts_saved_at_idx
  ON duty_roster_drafts (saved_at DESC, id);

CREATE TABLE duty_roster_draft_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL
    REFERENCES duty_roster_drafts (id) ON DELETE CASCADE,
  period_index smallint NOT NULL CHECK (period_index BETWEEN 1 AND 3),
  service_date date NOT NULL,
  role text NOT NULL CHECK (role IN ('auxiliary', 'driver')),
  participant_source text NOT NULL
    CHECK (participant_source IN ('personnel', 'synthetic')),
  personnel_id uuid REFERENCES personnel (id) ON DELETE RESTRICT,
  participant_ref text NOT NULL CHECK (length(trim(participant_ref)) > 0),
  name_snapshot text NOT NULL CHECK (length(trim(name_snapshot)) > 0),
  rank_snapshot text,
  category_snapshot text CHECK (
    category_snapshot IS NULL OR category_snapshot IN ('officer', 'enlisted')
  ),
  CONSTRAINT duty_roster_assignment_identity_check CHECK (
    (participant_source = 'personnel'
      AND personnel_id IS NOT NULL
      AND participant_ref = personnel_id::text)
    OR
    (participant_source = 'synthetic' AND personnel_id IS NULL)
  ),
  CONSTRAINT duty_roster_assignment_slot_unique
    UNIQUE (draft_id, period_index, service_date, role)
);
