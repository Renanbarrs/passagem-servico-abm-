ALTER TABLE service_passage_drafts
  DROP CONSTRAINT service_passage_drafts_status_check,
  ADD COLUMN finalized_at timestamptz,
  ADD COLUMN finalized_by uuid
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT service_passage_drafts_status_check
    CHECK (status IN ('draft', 'finalized')),
  ADD CONSTRAINT service_passage_drafts_finalization_state_check CHECK (
    (status = 'draft' AND finalized_at IS NULL AND finalized_by IS NULL)
    OR
    (status = 'finalized' AND finalized_at IS NOT NULL AND finalized_by IS NOT NULL)
  );

ALTER TABLE service_passages
  ADD COLUMN source_draft_id uuid
    REFERENCES service_passage_drafts (id) ON DELETE RESTRICT,
  ADD COLUMN created_by uuid
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  ADD COLUMN finalized_by uuid
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT service_passages_source_draft_unique UNIQUE (source_draft_id);

CREATE TABLE service_passage_personnel_refs (
  service_passage_id uuid NOT NULL
    REFERENCES service_passages (id) ON DELETE RESTRICT,
  reference_key text NOT NULL CHECK (length(trim(reference_key)) > 0),
  role text NOT NULL CHECK (
    role IN ('officer', 'auxiliary', 'driver', 'fueling_responsible')
  ),
  personnel_id uuid NOT NULL
    REFERENCES personnel (id) ON DELETE RESTRICT,
  name_snapshot text NOT NULL CHECK (length(trim(name_snapshot)) > 0),
  full_name_snapshot text,
  rank_snapshot text,
  category_snapshot text CHECK (
    category_snapshot IS NULL
    OR category_snapshot IN ('officer', 'enlisted')
  ),
  CONSTRAINT service_passage_personnel_ref_unique
    PRIMARY KEY (service_passage_id, reference_key)
);

CREATE INDEX service_passage_personnel_refs_personnel_idx
  ON service_passage_personnel_refs (personnel_id);
