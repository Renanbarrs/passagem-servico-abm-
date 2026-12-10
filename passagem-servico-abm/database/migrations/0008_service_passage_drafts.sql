CREATE TABLE service_passage_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL
    REFERENCES portal_auth_users (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status = 'draft'),
  draft_version integer NOT NULL DEFAULT 1
    CHECK (draft_version >= 1),
  creation_idempotency_key uuid NOT NULL,
  creation_payload_hash text NOT NULL
    CHECK (creation_payload_hash ~ '^[0-9a-f]{64}$'),
  data jsonb NOT NULL
    CHECK (jsonb_typeof(data) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_passage_draft_creation_idempotency_unique
    UNIQUE (created_by, creation_idempotency_key)
);

CREATE INDEX service_passage_drafts_owner_updated_idx
  ON service_passage_drafts (created_by, updated_at DESC, id);

CREATE TABLE service_passage_draft_personnel_refs (
  draft_id uuid NOT NULL
    REFERENCES service_passage_drafts (id) ON DELETE CASCADE,
  reference_key text NOT NULL CHECK (length(trim(reference_key)) > 0),
  role text NOT NULL CHECK (
    role IN ('officer', 'auxiliary', 'driver', 'fueling_responsible')
  ),
  personnel_id uuid NOT NULL
    REFERENCES personnel (id) ON DELETE RESTRICT,
  CONSTRAINT service_passage_draft_personnel_ref_unique
    PRIMARY KEY (draft_id, reference_key)
);

CREATE INDEX service_passage_draft_personnel_refs_personnel_idx
  ON service_passage_draft_personnel_refs (personnel_id);
