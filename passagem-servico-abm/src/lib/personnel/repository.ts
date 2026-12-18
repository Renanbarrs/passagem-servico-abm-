import "server-only";

import type { PoolClient } from "pg";
import type { PortalActor } from "@/lib/auth/permissions";
import {
  DatabaseConfigurationError,
  getPersonnelPool,
} from "@/lib/personnel/database";
import type {
  PersonnelInput,
  PersonnelRecord,
  PersonnelSelectionOption,
  ScaleEligibilityRecord,
  UnavailabilityInput,
  UnavailabilityRecord,
} from "@/lib/personnel/types";

const operationalToday = "(CURRENT_TIMESTAMP AT TIME ZONE 'America/Belem')::date";

export type ScaleEligibilitySnapshot = {
  sourceSnapshotAt: string;
  records: ScaleEligibilityRecord[];
};

const personnelSelect = `
  SELECT
    p.id,
    p.full_name AS "fullName",
    p.war_name AS "warName",
    p.rank,
    r.category,
    p.functional_id AS "functionalId",
    p.entry_date::text AS "entryDate",
    p.active,
    p.created_at AS "createdAt",
    p.updated_at AS "updatedAt",
    CASE WHEN e.id IS NULL THEN NULL ELSE json_build_object(
      'canAuxiliary', e.can_auxiliary,
      'canDriver', e.can_driver,
      'validFrom', e.valid_from::text,
      'validUntil', e.valid_until::text
    ) END AS eligibility
  FROM personnel p
  JOIN personnel_ranks r ON r.name = p.rank
  LEFT JOIN LATERAL (
    SELECT *
    FROM personnel_eligibility_history
    WHERE personnel_id = p.id
      AND status = 'active'
      AND valid_from <= GREATEST(${operationalToday}, p.entry_date)
      AND (valid_until IS NULL OR valid_until >= GREATEST(${operationalToday}, p.entry_date))
    ORDER BY valid_from DESC
    LIMIT 1
  ) e ON true
`;

export class PersonnelNotFoundError extends Error {
  constructor(message = "Registro não encontrado.") {
    super(message);
    this.name = "PersonnelNotFoundError";
  }
}

export class DuplicateFunctionalIdError extends Error {
  constructor() {
    super("Já existe militar com este identificador funcional.");
    this.name = "DuplicateFunctionalIdError";
  }
}

export class DuplicateUnavailabilityError extends Error {
  constructor() {
    super("Já existe indisponibilidade ativa igual para este militar.");
    this.name = "DuplicateUnavailabilityError";
  }
}

export class EligibilityScheduleConflictError extends Error {
  constructor() {
    super("Há habilitações futuras registradas. Revise o histórico antes de alterar as funções.");
    this.name = "EligibilityScheduleConflictError";
  }
}

export class DatabaseUnavailableError extends Error {
  constructor() {
    super("PostgreSQL local está indisponível. Inicie o banco e tente novamente.");
    this.name = "DatabaseUnavailableError";
  }
}

export async function listPersonnel(search = ""): Promise<PersonnelRecord[]> {
  const pool = getPersonnelPool();
  const query = search.trim();
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  try {
    const result = await pool.query<PersonnelRecord>(
      `${personnelSelect}
       WHERE $1 = '' OR p.full_name ILIKE $2 ESCAPE '\\'
          OR p.war_name ILIKE $2 ESCAPE '\\'
       ORDER BY p.active DESC, lower(p.war_name), p.id`,
      [query, pattern],
    );
    return result.rows;
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function listPersonnelOptions(input: {
  date: string;
  category?: "officer" | "enlisted";
  eligibility?: "auxiliary" | "driver" | "auxiliary-or-driver";
  availableOnDate?: boolean;
}): Promise<PersonnelSelectionOption[]> {
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<PersonnelSelectionOption>(
      `SELECT
         p.id,
         p.war_name AS name,
         p.full_name AS "fullName",
         p.rank,
         r.category,
         true AS active,
         COALESCE(e.can_auxiliary, false) AS "canAuxiliary",
         COALESCE(e.can_driver, false) AS "canDriver"
       FROM personnel p
       JOIN personnel_ranks r ON r.name = p.rank
       LEFT JOIN LATERAL (
         SELECT can_auxiliary, can_driver
         FROM personnel_eligibility_history
         WHERE personnel_id = p.id AND status = 'active'
           AND valid_from <= $1::date
           AND (valid_until IS NULL OR valid_until >= $1::date)
         ORDER BY valid_from DESC
         LIMIT 1
       ) e ON true
       WHERE p.active = true
         AND p.entry_date <= $1::date
         AND ($2::text IS NULL OR r.category = $2)
         AND (
           $3::text IS NULL
           OR ($3 = 'auxiliary' AND COALESCE(e.can_auxiliary, false))
           OR ($3 = 'driver' AND COALESCE(e.can_driver, false))
           OR ($3 = 'auxiliary-or-driver' AND
               (COALESCE(e.can_auxiliary, false) OR COALESCE(e.can_driver, false)))
         )
         AND (
           NOT $4::boolean
           OR NOT EXISTS (
             SELECT 1 FROM personnel_unavailabilities u
             WHERE u.personnel_id = p.id AND u.status = 'active'
               AND u.start_date <= $1::date AND u.end_date >= $1::date
           )
         )
       ORDER BY lower(p.war_name), p.rank, lower(p.full_name), p.id`,
      [
        input.date,
        input.category ?? null,
        input.eligibility ?? null,
        input.availableOnDate ?? false,
      ],
    );
    return result.rows;
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function getPersonnel(id: string): Promise<PersonnelRecord> {
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<PersonnelRecord>(
      `${personnelSelect} WHERE p.id = $1`,
      [id],
    );
    if (!result.rows[0]) throw new PersonnelNotFoundError("Militar não encontrado.");
    return result.rows[0];
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function savePersonnel(
  input: PersonnelInput,
  actor: PortalActor,
  id?: string,
): Promise<PersonnelRecord> {
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  try {
    await client.query("BEGIN");
    let person: PersonnelRecord;
    let beforeData: Record<string, unknown> | null = null;

    if (id) {
      const current = await client.query<PersonnelRecord>(
        `${personnelSelect} WHERE p.id = $1 FOR UPDATE OF p`,
        [id],
      );
      if (!current.rows[0]) throw new PersonnelNotFoundError("Militar não encontrado.");
      person = current.rows[0];
      beforeData = auditPersonnelSnapshot(person);
      const updated = await client.query<PersonnelRecord>(
        `UPDATE personnel
         SET full_name = $2, war_name = $3, rank = $4, functional_id = $5,
             entry_date = $6, active = $7, updated_at = now()
         WHERE id = $1
         RETURNING id, full_name AS "fullName", war_name AS "warName", rank,
                   functional_id AS "functionalId", entry_date::text AS "entryDate",
                   active, created_at AS "createdAt", updated_at AS "updatedAt"`,
        [
          id,
          input.fullName,
          input.warName,
          input.rank,
          input.functionalId,
          input.entryDate,
          input.active,
        ],
      );
      person = { ...updated.rows[0], eligibility: null };
    } else {
      const created = await client.query<PersonnelRecord>(
        `INSERT INTO personnel
          (full_name, war_name, rank, functional_id, entry_date, active)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, full_name AS "fullName", war_name AS "warName", rank,
                   functional_id AS "functionalId", entry_date::text AS "entryDate",
                   active, created_at AS "createdAt", updated_at AS "updatedAt"`,
        [
          input.fullName,
          input.warName,
          input.rank,
          input.functionalId,
          input.entryDate,
          input.active,
        ],
      );
      person = { ...created.rows[0], eligibility: null };
    }

    const eligibilityChange = await replaceEligibility(client, person.id, input);
    const saved = await client.query<PersonnelRecord>(
      `${personnelSelect} WHERE p.id = $1`,
      [person.id],
    );
    person = saved.rows[0];

    await insertAuditEvent(client, {
      actor,
      entityType: "personnel",
      entityId: person.id,
      action: id ? "updated" : "created",
      beforeData,
      afterData: auditPersonnelSnapshot(person),
    });
    if (eligibilityChange) {
      await insertAuditEvent(client, {
        actor,
        entityType: "eligibility",
        entityId: person.id,
        action: "updated",
        beforeData: eligibilityChange.before,
        afterData: eligibilityChange.after,
      });
    }
    if (beforeData?.active !== person.active && beforeData) {
      await insertAuditEvent(client, {
        actor,
        entityType: "personnel",
        entityId: person.id,
        action: person.active ? "reactivated" : "deactivated",
        beforeData: { active: beforeData.active },
        afterData: { active: person.active },
      });
    }

    await client.query("COMMIT");
    return person;
  } catch (error) {
    await rollback(client);
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function listUnavailabilities(): Promise<UnavailabilityRecord[]> {
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<UnavailabilityRecord>(
      `SELECT id, personnel_id AS "personnelId", kind, start_date::text AS "startDate",
              end_date::text AS "endDate", status,
              administrative_note AS "administrativeNote",
              created_at AS "createdAt", updated_at AS "updatedAt",
              cancelled_at AS "cancelledAt"
       FROM personnel_unavailabilities
       ORDER BY start_date DESC, created_at DESC`,
    );
    return result.rows;
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function createUnavailability(
  input: UnavailabilityInput,
  actor: PortalActor,
): Promise<UnavailabilityRecord> {
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  try {
    await client.query("BEGIN");
    const person = await client.query(
      "SELECT id FROM personnel WHERE id = $1 FOR KEY SHARE",
      [input.personnelId],
    );
    if (!person.rows[0]) throw new PersonnelNotFoundError("Militar não encontrado.");

    const result = await client.query<UnavailabilityRecord>(
      `INSERT INTO personnel_unavailabilities
        (personnel_id, kind, start_date, end_date, administrative_note)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, personnel_id AS "personnelId", kind,
                 start_date::text AS "startDate", end_date::text AS "endDate",
                 status, administrative_note AS "administrativeNote",
                 created_at AS "createdAt", updated_at AS "updatedAt",
                 cancelled_at AS "cancelledAt"`,
      [
        input.personnelId,
        input.kind,
        input.startDate,
        input.endDate,
        input.administrativeNote,
      ],
    );
    await insertAuditEvent(client, {
      actor,
      entityType: "unavailability",
      entityId: result.rows[0].id,
      action: "created",
      beforeData: null,
      afterData: auditUnavailabilitySnapshot(result.rows[0]),
    });
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await rollback(client);
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function updateUnavailability(
  id: string,
  input: UnavailabilityInput | { cancel: true },
  actor: PortalActor,
): Promise<UnavailabilityRecord> {
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  try {
    await client.query("BEGIN");
    const current = await client.query<UnavailabilityRecord>(
      `SELECT id, personnel_id AS "personnelId", kind,
              start_date::text AS "startDate", end_date::text AS "endDate",
              status, administrative_note AS "administrativeNote",
              created_at AS "createdAt", updated_at AS "updatedAt",
              cancelled_at AS "cancelledAt"
       FROM personnel_unavailabilities WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!current.rows[0]) {
      throw new PersonnelNotFoundError("Indisponibilidade não encontrada.");
    }
    if (current.rows[0].status === "cancelled") {
      throw new PersonnelNotFoundError("A indisponibilidade já foi cancelada.");
    }
    if (!("cancel" in input)) {
      const person = await client.query(
        "SELECT id FROM personnel WHERE id = $1 FOR KEY SHARE",
        [input.personnelId],
      );
      if (!person.rows[0]) {
        throw new PersonnelNotFoundError("Militar não encontrado.");
      }
    }

    const result =
      "cancel" in input
        ? await client.query<UnavailabilityRecord>(
            `UPDATE personnel_unavailabilities
             SET status = 'cancelled', cancelled_at = now(), updated_at = now()
             WHERE id = $1
             RETURNING id, personnel_id AS "personnelId", kind,
                       start_date::text AS "startDate", end_date::text AS "endDate",
                       status, administrative_note AS "administrativeNote",
                       created_at AS "createdAt", updated_at AS "updatedAt",
                       cancelled_at AS "cancelledAt"`,
            [id],
          )
        : await client.query<UnavailabilityRecord>(
            `UPDATE personnel_unavailabilities
             SET personnel_id = $2, kind = $3, start_date = $4, end_date = $5,
                 administrative_note = $6, updated_at = now()
             WHERE id = $1
             RETURNING id, personnel_id AS "personnelId", kind,
                       start_date::text AS "startDate", end_date::text AS "endDate",
                       status, administrative_note AS "administrativeNote",
                       created_at AS "createdAt", updated_at AS "updatedAt",
                       cancelled_at AS "cancelledAt"`,
            [
              id,
              input.personnelId,
              input.kind,
              input.startDate,
              input.endDate,
              input.administrativeNote,
            ],
          );
    await insertAuditEvent(client, {
      actor,
      entityType: "unavailability",
      entityId: id,
      action: "cancel" in input ? "cancelled" : "updated",
      beforeData: auditUnavailabilitySnapshot(current.rows[0]),
      afterData: auditUnavailabilitySnapshot(result.rows[0]),
    });
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await rollback(client);
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function getScaleEligibility(
  startDate: string,
  endDate: string,
  fictitiousOnly = false,
): Promise<ScaleEligibilityRecord[]> {
  const snapshot = await getScaleEligibilitySnapshot(
    startDate,
    endDate,
    fictitiousOnly,
  );
  return snapshot.records;
}

export async function getScaleEligibilitySnapshot(
  startDate: string,
  endDate: string,
  fictitiousOnly = false,
): Promise<ScaleEligibilitySnapshot> {
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<
      ScaleEligibilityRecord & { sourceSnapshotAt: string }
    >(
      `SELECT
         statement_timestamp()::text AS "sourceSnapshotAt",
         p.id, p.full_name AS "fullName", p.war_name AS "warName", p.rank, r.category,
         p.active, p.entry_date::text AS "entryDate",
         COALESCE(e.items, '[]'::json) AS eligibilities,
         COALESCE(u.items, '[]'::json) AS unavailabilities
       FROM personnel p
       JOIN personnel_ranks r ON r.name = p.rank
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'canAuxiliary', can_auxiliary,
           'canDriver', can_driver,
           'validFrom', valid_from::text,
           'validUntil', valid_until::text
         ) ORDER BY valid_from) AS items
         FROM personnel_eligibility_history
         WHERE personnel_id = p.id AND status = 'active'
           AND valid_from <= $2::date
           AND (valid_until IS NULL OR valid_until >= $1::date)
       ) e ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'startDate', start_date::text, 'endDate', end_date::text
         ) ORDER BY start_date) AS items
         FROM personnel_unavailabilities
         WHERE personnel_id = p.id AND status = 'active'
           AND start_date <= $2::date AND end_date >= $1::date
       ) u ON true
       WHERE p.active = true
         AND ($3::boolean = false OR upper(trim(p.war_name)) LIKE 'FICTÍCIO %')
         AND p.entry_date <= $2::date
         AND EXISTS (
           SELECT 1
           FROM personnel_eligibility_history eligibility
           WHERE eligibility.personnel_id = p.id
             AND eligibility.status = 'active'
             AND eligibility.valid_from <= $2::date
             AND (eligibility.valid_until IS NULL OR eligibility.valid_until >= $1::date)
         )
       ORDER BY p.active DESC, lower(p.war_name), p.id`,
      [startDate, endDate, fictitiousOnly],
    );
    const firstRow = result.rows[0];
    return {
      sourceSnapshotAt:
        firstRow?.sourceSnapshotAt ?? new Date().toISOString(),
      records: result.rows.map((row) => ({
        id: row.id,
        fullName: row.fullName,
        warName: row.warName,
        rank: row.rank,
        category: row.category,
        active: row.active,
        entryDate: row.entryDate,
        eligibilities: row.eligibilities,
        unavailabilities: row.unavailabilities,
      })),
    };
  } catch (error) {
    throwDatabaseError(error);
  }
}

async function replaceEligibility(
  client: PoolClient,
  personnelId: string,
  input: PersonnelInput,
) {
  const dateResult = await client.query<{ effectiveFrom: string }>(
    `SELECT GREATEST(${operationalToday}, $1::date)::text AS "effectiveFrom"`,
    [input.entryDate],
  );
  const effectiveFrom = dateResult.rows[0].effectiveFrom;
  const current = await client.query<{
    id: string;
    validFrom: string;
    validUntil: string | null;
    canAuxiliary: boolean;
    canDriver: boolean;
  }>(
    `SELECT id, valid_from::text AS "validFrom", valid_until::text AS "validUntil",
            can_auxiliary AS "canAuxiliary", can_driver AS "canDriver"
     FROM personnel_eligibility_history
     WHERE personnel_id = $1 AND status = 'active'
       AND (valid_until IS NULL OR valid_until >= $2::date)
     FOR UPDATE`,
    [personnelId, effectiveFrom],
  );
  const previous = current.rows;

  const atEffectiveDate = previous.find((row) => row.validFrom <= effectiveFrom);
  if (
    (atEffectiveDate?.canAuxiliary ?? false) === input.eligibility.canAuxiliary &&
    (atEffectiveDate?.canDriver ?? false) === input.eligibility.canDriver
  ) {
    return null;
  }
  if (previous.some((row) => row.validFrom > effectiveFrom)) {
    throw new EligibilityScheduleConflictError();
  }

  for (const row of previous) {
    if (row.validFrom >= effectiveFrom) {
      await client.query(
        `UPDATE personnel_eligibility_history
         SET status = 'cancelled', cancelled_at = now()
         WHERE id = $1`,
        [row.id],
      );
    } else {
      await client.query(
        `UPDATE personnel_eligibility_history
         SET valid_until = $2::date - 1
         WHERE id = $1`,
        [row.id, effectiveFrom],
      );
    }
  }

  if (input.eligibility.canAuxiliary) {
    await client.query(
      `INSERT INTO personnel_eligibility_history
        (personnel_id, can_auxiliary, can_driver, valid_from, valid_until)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        personnelId,
        input.eligibility.canAuxiliary,
        input.eligibility.canDriver,
        effectiveFrom,
        null,
      ],
    );
  }

  return {
    before: previous.map((row) => ({
        canAuxiliary: row.canAuxiliary,
        canDriver: row.canDriver,
        validFrom: row.validFrom,
        validUntil: row.validUntil,
      })),
    after: { ...input.eligibility, validFrom: effectiveFrom },
  };
}

async function insertAuditEvent(
  client: PoolClient,
  event: {
    actor: PortalActor;
    entityType: "personnel" | "eligibility" | "unavailability";
    entityId: string;
    action: "created" | "updated" | "deactivated" | "reactivated" | "cancelled";
    beforeData: unknown;
    afterData: unknown;
  },
) {
  const actorLink = await client.query<{ personnelId: string }>(
    `SELECT personnel_id::text AS "personnelId"
     FROM portal_account_personnel_links
     WHERE user_id = $1::uuid`,
    [event.actor.id],
  );
  await client.query(
    `INSERT INTO personnel_audit_events
      (entity_type, entity_id, action, actor_label, before_data, after_data,
       actor_kind, actor_id, actor_personnel_id, actor_role)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb,
             'authenticated', $7::uuid, $8::uuid, $9)`,
    [
      event.entityType,
      event.entityId,
      event.action,
      `${event.actor.name} (${event.actor.email})`,
      event.beforeData === null ? null : JSON.stringify(event.beforeData),
      event.afterData === null ? null : JSON.stringify(event.afterData),
      event.actor.id,
      actorLink.rows[0]?.personnelId ?? null,
      event.actor.role,
    ],
  );
}

async function connectClient(pool: ReturnType<typeof getPersonnelPool>) {
  try {
    return await pool.connect();
  } catch (error) {
    throwDatabaseError(error);
  }
}

async function rollback(client: PoolClient) {
  try {
    await client.query("ROLLBACK");
  } catch (error) {
    console.error("Não foi possível reverter a transação do cadastro:", error);
  }
}

function auditPersonnelSnapshot(person: PersonnelRecord) {
  return {
    fullName: person.fullName,
    warName: person.warName,
    rank: person.rank,
    category: person.category,
    functionalId: person.functionalId,
    entryDate: person.entryDate,
    active: person.active,
  };
}

function auditUnavailabilitySnapshot(record: UnavailabilityRecord) {
  return {
    personnelId: record.personnelId,
    kind: record.kind,
    startDate: record.startDate,
    endDate: record.endDate,
    status: record.status,
    administrativeNote: record.administrativeNote,
  };
}

function throwDatabaseError(error: unknown): never {
  if (
    error instanceof PersonnelNotFoundError ||
    error instanceof DuplicateFunctionalIdError ||
    error instanceof DuplicateUnavailabilityError ||
    error instanceof EligibilityScheduleConflictError ||
    error instanceof DatabaseUnavailableError ||
    error instanceof DatabaseConfigurationError
  ) {
    throw error;
  }
  const code = getDatabaseCode(error);
  if (
    code === "ECONNREFUSED" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "57P03"
  ) {
    throw new DatabaseUnavailableError();
  }
  if (code === "23505") {
    const constraint = getDatabaseConstraint(error);
    if (constraint === "personnel_functional_id_unique_idx") {
      throw new DuplicateFunctionalIdError();
    }
    if (constraint === "personnel_unavailability_active_unique_idx") {
      throw new DuplicateUnavailabilityError();
    }
  }
  if (error instanceof DatabaseConfigurationError) throw error;
  console.error("Erro no repositório de militares:", error);
  throw new Error("Não foi possível concluir a operação no banco local.");
}

function getDatabaseCode(error: unknown) {
  return isQueryError(error) ? error.code : undefined;
}

function getDatabaseConstraint(error: unknown) {
  return isQueryError(error) ? error.constraint : undefined;
}

function isQueryError(
  error: unknown,
): error is { code?: string; constraint?: string } {
  return typeof error === "object" && error !== null && "code" in error;
}
