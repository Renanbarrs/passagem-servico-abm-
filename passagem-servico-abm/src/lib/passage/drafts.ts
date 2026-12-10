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
} from "@/lib/passage/draft-validation";
import type {
  ServicePassageDraft,
  ServicePassageDraftData,
  ServicePassageDraftSummary,
} from "@/lib/passage/draft-types";
import { stableStringifyPassageDraftData } from "@/lib/passage/draft-types";

const draftSummarySelect = `
  SELECT
    d.id,
    d.status,
    d.draft_version AS "draftVersion",
    d.created_at AS "createdAt",
    d.updated_at AS "updatedAt",
    NULLIF(d.data #>> '{generalData,startDate}', '') AS "startDate",
    NULLIF(d.data #>> '{generalData,endDate}', '') AS "endDate",
    u.name || ' (' || u.email || ')' AS "ownerLabel"
  FROM service_passage_drafts d
  JOIN portal_auth_users u ON u.id = d.created_by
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
    NULLIF(d.data #>> '{generalData,startDate}', '') AS "startDate",
    NULLIF(d.data #>> '{generalData,endDate}', '') AS "endDate",
    u.name || ' (' || u.email || ')' AS "ownerLabel",
    d.created_by AS "createdBy",
    d.data
  FROM service_passage_drafts d
  JOIN portal_auth_users u ON u.id = d.created_by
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

export async function listServicePassageDrafts(
  actorId: string,
  canReadAll: boolean,
): Promise<ServicePassageDraftSummary[]> {
  if (!isUuid(actorId)) throw new ServicePassageDraftForbiddenError();
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<DraftRow>(
      `${draftSummarySelect}
       WHERE $1::boolean OR d.created_by = $2::uuid
       ORDER BY d.updated_at DESC, d.id
       LIMIT 100`,
      [canReadAll, actorId],
    );
    return result.rows.map(toSummary);
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function getServicePassageDraft(
  id: string,
  actorId: string,
  canReadAll: boolean,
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
    return toDraft(row);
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
  const data = parseServicePassageDraftData(input.data);
  const creationPayloadHash = hashPayload(data);
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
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
      const draft = await selectDraft(client, id);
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
    const draft = await selectDraft(client, existing.rows[0].id);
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
  expectedVersion: number;
  data: unknown;
}): Promise<UpdateServicePassageDraftResult> {
  if (!isUuid(input.id)) throw new ServicePassageDraftNotFoundError();
  if (!isUuid(input.actorId)) throw new ServicePassageDraftForbiddenError();
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new InputValidationError("A versão esperada do rascunho é inválida.");
  }
  const data = parseServicePassageDraftData(input.data);
  const pool = getPersonnelPool();
  const client = await connectClient(pool);
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const current = await client.query<{
      createdBy: string;
      draftVersion: number;
      status: "draft";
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
    if (current.rows[0].createdBy !== input.actorId) {
      throw new ServicePassageDraftForbiddenError();
    }
    if (
      current.rows[0].status !== "draft" ||
      current.rows[0].draftVersion !== input.expectedVersion
    ) {
      throw new ServicePassageDraftVersionConflictError();
    }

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
    const draft = await selectDraft(client, input.id);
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

async function selectDraft(
  client: PoolClient,
  id: string,
): Promise<ServicePassageDraft> {
  const result = await client.query<DraftRow>(
    `${draftDetailSelect}
     WHERE d.id = $1::uuid`,
    [id],
  );
  if (result.rowCount !== 1) throw new ServicePassageDraftNotFoundError();
  return toDraft(result.rows[0]);
}

type DraftSummaryRow = QueryResultRow & {
  id: string;
  status: "draft";
  draftVersion: number;
  createdAt: Date | string;
  updatedAt: Date | string;
  startDate: string | null;
  endDate: string | null;
  ownerLabel: string | null;
};

type DraftRow = DraftSummaryRow & {
  data: unknown;
};

function toSummary(row: DraftSummaryRow): ServicePassageDraftSummary {
  return {
    id: row.id,
    status: row.status,
    draftVersion: row.draftVersion,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
    startDate: row.startDate,
    endDate: row.endDate,
    ownerLabel: row.ownerLabel,
  };
}

function toDraft(row: DraftRow): ServicePassageDraft {
  return {
    ...toSummary(row),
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

function hashPayload(data: ServicePassageDraftData) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new DatabaseConfigurationError(
      "BETTER_AUTH_SECRET não está configurada para proteger a idempotência.",
    );
  }
  return createHmac("sha256", secret)
    .update(stableStringifyPassageDraftData(data))
    .digest("hex");
}

function throwDatabaseError(error: unknown): never {
  if (
    error instanceof InputValidationError ||
    error instanceof ServicePassageDraftNotFoundError ||
    error instanceof ServicePassageDraftForbiddenError ||
    error instanceof ServicePassageDraftVersionConflictError ||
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
