CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE personnel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (length(trim(full_name)) > 0),
  war_name text NOT NULL CHECK (length(trim(war_name)) > 0),
  rank text NOT NULL CHECK (length(trim(rank)) > 0),
  functional_id text,
  entry_date date NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT personnel_functional_id_nonempty_check
    CHECK (functional_id IS NULL OR length(trim(functional_id)) > 0)
);

CREATE UNIQUE INDEX personnel_functional_id_unique_idx
  ON personnel (lower(trim(functional_id)))
  WHERE functional_id IS NOT NULL;

CREATE INDEX personnel_active_war_name_idx
  ON personnel (active, lower(war_name), id);

CREATE TABLE personnel_eligibility_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  personnel_id uuid NOT NULL
    REFERENCES personnel (id) ON DELETE RESTRICT,
  can_auxiliary boolean NOT NULL,
  can_driver boolean NOT NULL,
  valid_from date NOT NULL,
  valid_until date,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  CONSTRAINT personnel_driver_requires_auxiliary_check
    CHECK (NOT can_driver OR can_auxiliary),
  CONSTRAINT personnel_eligibility_nonempty_check
    CHECK (can_auxiliary OR can_driver),
  CONSTRAINT personnel_eligibility_period_check
    CHECK (valid_until IS NULL OR valid_until >= valid_from),
  CONSTRAINT personnel_eligibility_cancellation_check
    CHECK (
      (status = 'active' AND cancelled_at IS NULL)
      OR (status = 'cancelled' AND cancelled_at IS NOT NULL)
    ),
  CONSTRAINT personnel_eligibility_no_overlap
    EXCLUDE USING gist (
      personnel_id WITH =,
      daterange(valid_from, COALESCE(valid_until + 1, 'infinity'::date), '[)') WITH &&
    )
    WHERE (status = 'active')
);

CREATE INDEX personnel_eligibility_member_role_idx
  ON personnel_eligibility_history (personnel_id, valid_from DESC)
  WHERE status = 'active';

CREATE TABLE personnel_unavailabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  personnel_id uuid NOT NULL
    REFERENCES personnel (id) ON DELETE RESTRICT,
  kind text NOT NULL
    CHECK (kind IN ('vacation', 'leave', 'course', 'other')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'cancelled')),
  administrative_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  CONSTRAINT personnel_unavailability_period_check
    CHECK (end_date >= start_date),
  CONSTRAINT personnel_unavailability_cancellation_check
    CHECK (
      (status = 'active' AND cancelled_at IS NULL)
      OR (status = 'cancelled' AND cancelled_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX personnel_unavailability_active_unique_idx
  ON personnel_unavailabilities (personnel_id, kind, start_date, end_date)
  WHERE status = 'active';

CREATE INDEX personnel_unavailability_period_idx
  ON personnel_unavailabilities (personnel_id, start_date, end_date)
  WHERE status = 'active';

CREATE TABLE personnel_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL
    CHECK (entity_type IN ('personnel', 'eligibility', 'unavailability')),
  entity_id uuid NOT NULL,
  action text NOT NULL
    CHECK (action IN ('created', 'updated', 'deactivated', 'reactivated', 'cancelled')),
  actor_label text NOT NULL,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX personnel_audit_entity_idx
  ON personnel_audit_events (entity_type, entity_id, created_at DESC);
