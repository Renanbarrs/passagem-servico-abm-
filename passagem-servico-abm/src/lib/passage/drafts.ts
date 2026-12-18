import "server-only";

import { createHmac } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import {
  DatabaseConfigurationError,
  getPersonnelPool,
} from "@/lib/personnel/database";
import {
  DatabaseUnavailableError,
} from "@/lib/personnel/repository";
import { InputValidationError, isUuid } from "@/lib/personnel/validation";
import {
  collectPassageDraftPersonnelReferences,
  parseServicePassageDraftData,
  parseServicePassageDraftRequestData,
} from "@/lib/passage/draft-validation";
import { resolvePassageDraftPersonnelSnapshots } from "@/lib/passage/personnel-snapshots";
import { getPassageFinalizationWarnings } from "@/lib/passage/finalization-validation";
import {
  serviceVehicles,
} from "@/lib/passage/constants";
import type {
  FinalizedServicePassageSummary,
  ServicePassageDraft,
  ServicePassageDraftData,
  ServicePassageDraftRequestData,
  ServicePassageDraftSummary,
} from "@/lib/passage/draft-types";
import {
  stableStringifyPassageDraftRequestData,
  toServicePassageDraftRequestData,
} from "@/lib/passage/draft-types";
import { parseNonNegativeSafeInteger } from "@/lib/passage/validation";

const draftSummarySelect = `
  SELECT
    d.id,
    d.status,
    d.draft_version AS "draftVersion",
    d.created_at AS "createdAt",
    d.updated_at AS "updatedAt",
    d.finalized_at AS "finalizedAt",
    d.created_by AS "createdBy",
    sp.id AS "servicePassageId",
    NULLIF(d.data #>> '{generalData,startDate}', '') AS "startDate",
    NULLIF(d.data #>> '{generalData,endDate}', '') AS "endDate",
    u.name || ' (' || u.email || ')' AS "ownerLabel"
  FROM service_passage_drafts d
  JOIN portal_auth_users u ON u.id = d.created_by
  LEFT JOIN service_passages sp ON sp.source_draft_id = d.id
`;

type IdempotencyRow = QueryResultRow & {
  id: string;
  creationPayloadHash: string;
};

const draftDetailSelect = `
  SELECT
    d.id,
    d.status,
    d.draft_version AS "draftVersion",
    d.created_at AS "createdAt",
    d.updated_at AS "updatedAt",
    d.finalized_at AS "finalizedAt",
    sp.id AS "servicePassageId",
    NULLIF(d.data #>> '{generalData,startDate}', '') AS "startDate",
    NULLIF(d.data #>> '{generalData,endDate}', '') AS "endDate",
    u.name || ' (' || u.email || ')' AS "ownerLabel",
    d.created_by AS "createdBy",
    d.data
  FROM service_passage_drafts d
  JOIN portal_auth_users u ON u.id = d.created_by
  LEFT JOIN service_passages sp ON sp.source_draft_id = d.id
`;

export class ServicePassageDraftNotFoundError extends Error {
  constructor() {
    super("O rascunho da Passagem não foi encontrado.");
    this.name = "ServicePassageDraftNotFoundError";
  }
}

export class ServicePassageDraftForbiddenError extends Error {
  constructor() {
    super("Sua conta não pode consultar ou editar este rascunho.");
    this.name = "ServicePassageDraftForbiddenError";
  }
}

export class ServicePassageDraftVersionConflictError extends Error {
  constructor() {
    super(
      "Este rascunho foi atualizado em outra operação. Seus campos locais foram preservados; recarregue a versão mais recente antes de salvar novamente.",
    );
    this.name = "ServicePassageDraftVersionConflictError";
  }
}

export class ServicePassageDraftFinalizedError extends Error {
  constructor() {
    super("Esta passagem já foi finalizada e não aceita edição comum.");
    this.name = "ServicePassageDraftFinalizedError";
  }
}

export class ServicePassageDraftFinalizationConflictError extends Error {
  constructor() {
    super(
      "Este rascunho já foi finalizado em outra operação. Recarregue o registro antes de continuar.",
    );
    this.name = "ServicePassageDraftFinalizationConflictError";
  }
}

export class ServicePassageDraftIdempotencyConflictError extends Error {
  constructor() {
    super(
      "A chave de criação já foi usada com outros dados. Atualize a lista antes de tentar novamente.",
    );
    this.name = "ServicePassageDraftIdempotencyConflictError";
  }
}

export type CreateServicePassageDraftResult = {
  draft: ServicePassageDraft;
  created: boolean;
  replayed: boolean;
};

export type UpdateServicePassageDraftResult = {
  draft: ServicePassageDraft;
  replayed: boolean;
};

export type FinalizeServicePassageDraftResult = {
  draft: ServicePassageDraft;
  replayed: boolean;
};

export async function listServicePassageDrafts(
  actorId: string,
  canReadAll: boolean,
  canEditAll: boolean,
): Promise<ServicePassageDraftSummary[]> {
  if (!isUuid(actorId)) throw new ServicePassageDraftForbiddenError();
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<DraftRow>(
      `${draftSummarySelect}
       WHERE d.status = 'draft'
         AND ($1::boolean OR d.created_by = $2::uuid)
       ORDER BY d.updated_at DESC, d.id
       LIMIT 100`,
      [canReadAll, actorId],
    );
    return result.rows.map((row) =>
      toSummary(row, canEditAll || row.createdBy === actorId),
    );
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function listFinalizedServicePassages(
  actorId: string,
  canReadAll: boolean,
): Promise<FinalizedServicePassageSummary[]> {
  if (!isUuid(actorId)) throw new ServicePassageDraftForbiddenError();
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<DraftSummaryRow>(
      `${draftSummarySelect}
       WHERE d.status = 'finalized'
         AND sp.id IS NOT NULL
         AND ($1::boolean OR d.created_by = $2::uuid)
       ORDER BY d.finalized_at DESC, d.id
       LIMIT 100`,
      [canReadAll, actorId],
    );
    return result.rows.map(toFinalizedSummary);
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function getServicePassageDraft(
  id: string,
  actorId: string,
  canReadAll: boolean,
  canEditAll: boolean,
): Promise<ServicePassageDraft> {
  if (!isUuid(id)) throw new ServicePassageDraftNotFoundError();
  if (!isUuid(actorId)) throw new ServicePassageDraftForbiddenError();
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<DraftRow & { createdBy: string }>(
      `${draftDetailSelect}
       WHERE d.id = $1`,
      [id],
    );
    if (result.rowCount !== 1) throw new ServicePassageDraftNotFoundError();
    const row = result.rows[0];
    if (!canReadAll && row.createdBy !== actorId) {
      throw new ServicePassageDraftForbiddenError();
    }
    return toDraft(row, canEditAll || row.createdBy === actorId);
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function createServicePassageDraft(input: {
  actorId: string;
  idempotencyKey: string;
  data: unknown;
}): Promise<CreateServicePassageDraftResult> {
  if (
    !isUuid(input.actorId) ||
    !isUuid(input.idempotencyKey)
  ) {
    throw new InputValidationError("A identidade ou chave idempotente é inválida.");
  }
  const requestData = parseServicePassageDraftRequestData(input.data);
  const creationPayloadHash = hashPayload(
    toServicePassageDraftRequestData(requestData),
  );
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const data = await resolvePassageDraftPersonnelSnapshots(
      client,
      requestData,
    );
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO service_passage_drafts (
         created_by,
         updated_by,
         creation_idempotency_key,
         creation_payload_hash,
         data
       ) VALUES ($1::uuid, $1::uuid, $2::uuid, $3, $4::jsonb)
       ON CONFLICT (created_by, creation_idempotency_key) DO NOTHING
       RETURNING id`,
      [
        input.actorId,
        input.idempotencyKey,
        creationPayloadHash,
        JSON.stringify(data),
      ],
    );

    if (inserted.rowCount === 1) {
      const id = inserted.rows[0].id;
      await replacePersonnelReferences(client, id, data);
      const draft = await selectDraft(client, id, true);
      await client.query("COMMIT");
      transactionStarted = false;
      return { draft, created: true, replayed: false };
    }

    const existing = await client.query<IdempotencyRow>(
      `SELECT id, creation_payload_hash AS "creationPayloadHash"
       FROM service_passage_drafts
       WHERE created_by = $1::uuid
         AND creation_idempotency_key = $2::uuid
       FOR UPDATE`,
      [input.actorId, input.idempotencyKey],
    );
    if (existing.rowCount !== 1) {
      throw new DatabaseUnavailableError();
    }
    if (existing.rows[0].creationPayloadHash !== creationPayloadHash) {
      throw new ServicePassageDraftIdempotencyConflictError();
    }
    const draft = await selectDraft(client, existing.rows[0].id, true);
    await client.query("COMMIT");
    transactionStarted = false;
    return { draft, created: false, replayed: true };
  } catch (error) {
    await rollback(client, transactionStarted);
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function updateServicePassageDraft(input: {
  id: string;
  actorId: string;
  canEditAll: boolean;
  expectedVersion: number;
  data: unknown;
}): Promise<UpdateServicePassageDraftResult> {
  if (!isUuid(input.id)) throw new ServicePassageDraftNotFoundError();
  if (!isUuid(input.actorId)) throw new ServicePassageDraftForbiddenError();
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new InputValidationError("A versão esperada do rascunho é inválida.");
  }
  const requestData = parseServicePassageDraftRequestData(input.data);
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const current = await client.query<{
      createdBy: string;
      draftVersion: number;
      status: "draft" | "finalized";
    }>(
      `SELECT
         created_by AS "createdBy",
         draft_version AS "draftVersion",
         status
       FROM service_passage_drafts
       WHERE id = $1::uuid
       FOR UPDATE`,
      [input.id],
    );
    if (current.rowCount !== 1) throw new ServicePassageDraftNotFoundError();
    if (!input.canEditAll && current.rows[0].createdBy !== input.actorId) {
      throw new ServicePassageDraftForbiddenError();
    }
    if (current.rows[0].status === "finalized") {
      throw new ServicePassageDraftFinalizedError();
    }
    if (current.rows[0].draftVersion !== input.expectedVersion) {
      throw new ServicePassageDraftVersionConflictError();
    }

    const data = await resolvePassageDraftPersonnelSnapshots(
      client,
      requestData,
    );
    const updated = await client.query(
      `UPDATE service_passage_drafts
       SET data = $2::jsonb,
           draft_version = draft_version + 1,
           updated_by = $3::uuid,
           updated_at = now()
       WHERE id = $1::uuid
         AND draft_version = $4
         AND status = 'draft'`,
      [input.id, JSON.stringify(data), input.actorId, input.expectedVersion],
    );
    if (updated.rowCount !== 1) {
      throw new ServicePassageDraftVersionConflictError();
    }
    await replacePersonnelReferences(client, input.id, data);
    const draft = await selectDraft(client, input.id, true);
    await client.query("COMMIT");
    transactionStarted = false;
    return { draft, replayed: false };
  } catch (error) {
    await rollback(client, transactionStarted);
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function finalizeServicePassageDraft(input: {
  id: string;
  actorId: string;
  canEditAll: boolean;
  expectedVersion: number;
}): Promise<FinalizeServicePassageDraftResult> {
  if (!isUuid(input.id)) throw new ServicePassageDraftNotFoundError();
  if (!isUuid(input.actorId)) throw new ServicePassageDraftForbiddenError();
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new InputValidationError("A versão esperada do rascunho é inválida.");
  }

  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const current = await client.query<{
      createdBy: string;
      draftVersion: number;
      status: "draft" | "finalized";
      data: unknown;
    }>(
      `SELECT
         created_by AS "createdBy",
         draft_version AS "draftVersion",
         status,
         data
       FROM service_passage_drafts
       WHERE id = $1::uuid
       FOR UPDATE`,
      [input.id],
    );
    if (current.rowCount !== 1) throw new ServicePassageDraftNotFoundError();
    const row = current.rows[0];
    if (!input.canEditAll && row.createdBy !== input.actorId) {
      throw new ServicePassageDraftForbiddenError();
    }

    if (row.status === "finalized") {
      if (row.draftVersion !== input.expectedVersion + 1) {
        throw new ServicePassageDraftFinalizationConflictError();
      }
      const replayedDraft = await selectDraft(client, input.id, false);
      if (!replayedDraft.servicePassageId) {
        throw new DatabaseUnavailableError();
      }
      await client.query("COMMIT");
      transactionStarted = false;
      return { draft: replayedDraft, replayed: true };
    }
    if (row.draftVersion !== input.expectedVersion) {
      throw new ServicePassageDraftVersionConflictError();
    }

    const data = parseServicePassageDraftData(row.data);
    const warnings = getPassageFinalizationWarnings({
      generalData: data.generalData,
      vehicleData: data.vehicleData,
      fuelings: data.fuelings.entries,
      currentFueling: data.fuelings.current,
      occurrences: data.alterations.occurrences,
      currentOccurrence: data.alterations.current,
    });
    if (warnings.length > 0) {
      throw new InputValidationError(
        `Não é possível finalizar a passagem. ${warnings.join(" ")}`,
      );
    }

    const passageId = await insertFinalizedPassage(
      client,
      input.id,
      input.actorId,
      row.createdBy,
      data,
    );
    const updated = await client.query(
      `UPDATE service_passage_drafts
       SET status = 'finalized',
           finalized_at = now(),
           finalized_by = $3::uuid,
           draft_version = draft_version + 1,
           updated_by = $3::uuid,
           updated_at = now()
       WHERE id = $1::uuid
         AND draft_version = $2
         AND status = 'draft'`,
      [input.id, input.expectedVersion, input.actorId],
    );
    if (updated.rowCount !== 1) {
      throw new ServicePassageDraftVersionConflictError();
    }

    const draft = await selectDraft(client, input.id, false);
    if (draft.servicePassageId !== passageId) {
      throw new DatabaseUnavailableError();
    }
    await client.query("COMMIT");
    transactionStarted = false;
    return { draft, replayed: false };
  } catch (error) {
    await rollback(client, transactionStarted);
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

async function replacePersonnelReferences(
  client: PoolClient,
  draftId: string,
  data: ServicePassageDraftData,
) {
  const references = collectPassageDraftPersonnelReferences(data);
  const ids = [...new Set(references.map((reference) => reference.personnelId))];
  if (ids.length > 0) {
    const existing = await client.query<{ id: string }>(
      "SELECT id::text AS id FROM personnel WHERE id = ANY($1::uuid[])",
      [ids],
    );
    if (existing.rowCount !== ids.length) {
      throw new InputValidationError(
        "Um militar selecionado não está mais disponível no cadastro central.",
      );
    }
  }

  await client.query(
    "DELETE FROM service_passage_draft_personnel_refs WHERE draft_id = $1::uuid",
    [draftId],
  );
  for (const reference of references) {
    await client.query(
      `INSERT INTO service_passage_draft_personnel_refs (
         draft_id, reference_key, role, personnel_id
       ) VALUES ($1::uuid, $2, $3, $4::uuid)`,
      [
        draftId,
        reference.referenceKey,
        reference.role,
        reference.personnelId,
      ],
    );
  }
}

async function insertFinalizedPassage(
  client: PoolClient,
  sourceDraftId: string,
  actorId: string,
  ownerId: string,
  data: ServicePassageDraftData,
) {
  const { generalData } = data;
  const passageResult = await client.query<{ id: string }>(
    `INSERT INTO service_passages (
       date_start,
       time_start,
       date_end,
       time_end,
       officer_name_snapshot,
       auxiliary_name_snapshot,
       driver_name_snapshot,
       status,
       finalized_at,
       source_draft_id,
       created_by,
       finalized_by
     ) VALUES (
       $1::date,
       $2::time,
       $3::date,
       $4::time,
       $5,
       $6,
       $7,
       'finalized',
       now(),
       $8::uuid,
       $9::uuid,
       $10::uuid
     )
     RETURNING id`,
    [
      generalData.startDate,
      generalData.startTime,
      generalData.endDate,
      generalData.endTime,
      generalData.officerName.trim(),
      generalData.auxiliaryName.trim(),
      generalData.driverName.trim(),
      sourceDraftId,
      ownerId,
      actorId,
    ],
  );
  const passageId = passageResult.rows[0].id;

  for (const vehicle of serviceVehicles) {
    const dataForVehicle = data.vehicleData[vehicle.id];
    const initialOdometer = getOptionalOdometer(
      dataForVehicle.initialOdometer,
    );
    const finalOdometer = getOptionalOdometer(dataForVehicle.finalOdometer);
    await client.query(
      `INSERT INTO service_vehicles (
         service_passage_id,
         vehicle_id,
         model_snapshot,
         fuel_type_snapshot,
         status,
         odometer_initial,
         odometer_final,
         tank_level,
         notes
       ) VALUES (
         $1::uuid, $2, $3, $4, $5, $6, $7, $8, $9
       )`,
      [
        passageId,
        vehicle.id,
        vehicle.model,
        vehicle.fuel,
        dataForVehicle.status === "Operacional" ? "operational" : "down",
        initialOdometer,
        finalOdometer,
        dataForVehicle.tankLevel || null,
        dataForVehicle.notes.trim(),
      ],
    );
  }

  for (const fueling of data.fuelings.entries) {
    await client.query(
      `INSERT INTO fuelings (
         service_passage_id,
         vehicle_id,
         date,
         time,
         responsible_name_snapshot,
         odometer,
         liters,
         amount,
         balance
       ) VALUES (
         $1::uuid, $2, $3::date, $4::time, $5, $6, $7, $8, $9
       )`,
      [
        passageId,
        fueling.vehicleId,
        fueling.date,
        fueling.time,
        fueling.responsible.trim(),
        fueling.odometer,
        fueling.liters,
        fueling.amount,
        fueling.balance,
      ],
    );
  }

  for (const occurrence of data.alterations.occurrences) {
    await client.query(
      `INSERT INTO occurrences (
         service_passage_id,
         category_code,
         occurred_date,
         occurred_time,
         description,
         is_no_change
       ) VALUES ($1::uuid, $2, $3::date, $4::time, $5, $6)`,
      [
        passageId,
        occurrenceCategoryCode(occurrence.category),
        occurrence.date || null,
        occurrence.time || null,
        occurrence.description,
        occurrence.isNoChange,
      ],
    );
  }

  for (const [sector, description] of Object.entries(
    data.alterations.actionsBySector,
  )) {
    if (!description.trim()) continue;
    await client.query(
      `INSERT INTO service_actions (
         service_passage_id, sector, description
       ) VALUES ($1::uuid, $2, $3)`,
      [passageId, sector, description.trim()],
    );
  }

  const references = collectPassageDraftPersonnelReferences(data).filter(
    (reference) => !reference.referenceKey.startsWith("fueling-current:"),
  );
  for (const reference of references) {
    const snapshot = getPersonnelSnapshot(data, reference.referenceKey);
    if (!snapshot) {
      throw new InputValidationError(
        "Não foi possível preservar o snapshot de um militar selecionado.",
      );
    }
    await client.query(
      `INSERT INTO service_passage_personnel_refs (
         service_passage_id,
         reference_key,
         role,
         personnel_id,
         name_snapshot,
         full_name_snapshot,
         rank_snapshot,
         category_snapshot
       ) VALUES ($1::uuid, $2, $3, $4::uuid, $5, $6, $7, $8)`,
      [
        passageId,
        reference.referenceKey,
        reference.role,
        reference.personnelId,
        snapshot.name.trim(),
        snapshot.fullName,
        snapshot.rank,
        snapshot.category,
      ],
    );
  }

  return passageId;
}

function getOptionalOdometer(value: string) {
  if (!value.trim()) return null;
  const parsed = parseNonNegativeSafeInteger(value);
  if (parsed === null) {
    throw new InputValidationError("O hodômetro informado é inválido.");
  }
  return parsed;
}

function occurrenceCategoryCode(category: string) {
  switch (category) {
    case "Viaturas":
      return "vehicles";
    case "Patrimônio":
      return "property";
    case "Pessoal":
      return "personnel";
    case "Instalações":
      return "facilities";
    case "Instruções e atividades":
      return "activities";
    case "Outros":
      return "other";
    case "Sem alteração":
      return "no_change";
    default:
      throw new InputValidationError(
        "A categoria de uma ocorrência não é reconhecida.",
      );
  }
}

function getPersonnelSnapshot(
  data: ServicePassageDraftData,
  referenceKey: string,
) {
  const { generalData } = data;
  if (referenceKey === "officer") {
    return {
      name: generalData.officerName,
      fullName: generalData.officerFullName,
      rank: generalData.officerRank,
      category: generalData.officerCategory,
    };
  }
  if (referenceKey === "auxiliary") {
    return {
      name: generalData.auxiliaryName,
      fullName: generalData.auxiliaryFullName,
      rank: generalData.auxiliaryRank,
      category: generalData.auxiliaryCategory,
    };
  }
  if (referenceKey === "driver") {
    return {
      name: generalData.driverName,
      fullName: generalData.driverFullName,
      rank: generalData.driverRank,
      category: generalData.driverCategory,
    };
  }
  if (referenceKey.startsWith("fueling:")) {
    const fuelingId = Number(referenceKey.slice("fueling:".length));
    const fueling = data.fuelings.entries.find(({ id }) => id === fuelingId);
    if (!fueling) return null;
    return {
      name: fueling.responsible,
      fullName: fueling.responsibleFullName,
      rank: fueling.responsibleRank,
      category: fueling.responsibleCategory,
    };
  }
  return null;
}

async function selectDraft(
  client: PoolClient,
  id: string,
  canEdit = false,
): Promise<ServicePassageDraft> {
  const result = await client.query<DraftRow>(
    `${draftDetailSelect}
     WHERE d.id = $1::uuid`,
    [id],
  );
  if (result.rowCount !== 1) throw new ServicePassageDraftNotFoundError();
  return toDraft(result.rows[0], canEdit);
}

type DraftSummaryRow = QueryResultRow & {
  id: string;
  status: "draft" | "finalized";
  createdBy: string;
  draftVersion: number;
  createdAt: Date | string;
  updatedAt: Date | string;
  finalizedAt: Date | string | null;
  servicePassageId: string | null;
  startDate: string | null;
  endDate: string | null;
  ownerLabel: string | null;
};

type DraftRow = DraftSummaryRow & {
  data: unknown;
};

function toSummary(
  row: DraftSummaryRow,
  canEdit: boolean,
): ServicePassageDraftSummary {
  return {
    id: row.id,
    status: row.status,
    canEdit,
    draftVersion: row.draftVersion,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
    finalizedAt: row.finalizedAt
      ? new Date(row.finalizedAt).toISOString()
      : null,
    servicePassageId: row.servicePassageId,
    startDate: row.startDate,
    endDate: row.endDate,
    ownerLabel: row.ownerLabel,
  };
}

function toFinalizedSummary(
  row: DraftSummaryRow,
): FinalizedServicePassageSummary {
  const summary = toSummary(row, false);
  if (
    summary.status !== "finalized" ||
    !summary.finalizedAt ||
    !summary.servicePassageId
  ) {
    throw new Error("O registro finalizado não possui vínculo completo.");
  }
  return {
    ...summary,
    status: "finalized",
    canEdit: false,
    finalizedAt: summary.finalizedAt,
    servicePassageId: summary.servicePassageId,
  };
}

function toDraft(row: DraftRow, canEdit: boolean): ServicePassageDraft {
  return {
    ...toSummary(row, canEdit),
    data: parseServicePassageDraftData(row.data),
  };
}

async function connectClient(
  pool: ReturnType<typeof getPersonnelPool>,
): Promise<PoolClient> {
  try {
    return await pool.connect();
  } catch (error) {
    throwDatabaseError(error);
  }
}

async function rollback(client: PoolClient, started: boolean) {
  if (!started) return;
  try {
    await client.query("ROLLBACK");
  } catch (error) {
    console.error(
      "Falha ao reverter a persistência de rascunho da Passagem:",
      error instanceof Error ? error.name : "erro não identificado",
    );
  }
}

function hashPayload(data: ServicePassageDraftRequestData) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new DatabaseConfigurationError(
      "BETTER_AUTH_SECRET não está configurada para proteger a idempotência.",
    );
  }
  return createHmac("sha256", secret)
    .update(stableStringifyPassageDraftRequestData(data))
    .digest("hex");
}

function throwDatabaseError(error: unknown): never {
  if (
    error instanceof InputValidationError ||
    error instanceof ServicePassageDraftNotFoundError ||
    error instanceof ServicePassageDraftForbiddenError ||
    error instanceof ServicePassageDraftVersionConflictError ||
    error instanceof ServicePassageDraftFinalizedError ||
    error instanceof ServicePassageDraftFinalizationConflictError ||
    error instanceof ServicePassageDraftIdempotencyConflictError ||
    error instanceof DatabaseConfigurationError ||
    error instanceof DatabaseUnavailableError
  ) {
    throw error;
  }
  if (hasDatabaseCode(error, "23503")) {
    throw new InputValidationError(
      "Um militar ou usuário relacionado ao rascunho não está mais disponível.",
    );
  }
  if (hasDatabaseCode(error, "23505")) {
    throw new ServicePassageDraftIdempotencyConflictError();
  }
  console.error(
    "Falha na persistência do rascunho da Passagem:",
    error instanceof Error ? error.name : "erro não identificado",
  );
  throw new DatabaseUnavailableError();
}

function hasDatabaseCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}
