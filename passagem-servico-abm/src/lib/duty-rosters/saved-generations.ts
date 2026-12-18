import "server-only";

import type { PoolClient, QueryResultRow } from "pg";
import { isGenerationJob } from "@/lib/duty-rosters/generation-monitor";
import type { GenerationJob } from "@/lib/duty-rosters/generation-jobs";
import {
  parseContinuityReport,
  type ContinuityReport,
} from "@/lib/duty-rosters/continuity";
import {
  getSimulationEndDate,
  isUsableSimulationResult,
  type SimulationResult,
} from "@/lib/duty-rosters/simulation";
import {
  DatabaseConfigurationError,
  getPersonnelPool,
} from "@/lib/personnel/database";
import { DatabaseUnavailableError } from "@/lib/personnel/repository";
import { isValidIsoDate } from "@/lib/personnel/validation";
import type {
  SavedGenerationAdministrativeStatus,
  SavedGenerationAssignment,
  SavedGenerationDetail,
  SavedGenerationEvent,
  SavedGenerationExperimentalDecision,
  SavedGenerationKind,
  SavedGenerationParticipantOrigin,
  SavedGenerationPreparation,
  SavedGenerationSummary,
} from "@/lib/duty-rosters/saved-generation-types";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const summarySelect = `
  SELECT
    d.id,
    d.created_by AS "createdBy",
    owner.name || ' (' || owner.email || ')' AS "ownerLabel",
    d.source_job_id AS "sourceJobId",
    d.result_version AS "resultVersion",
    d.supersedes_draft_id AS "supersedesDraftId",
    d.result_kind AS kind,
    d.period_start::text AS "startDate",
    d.period_end::text AS "endDate",
    d.administrative_status AS "administrativeStatus",
    d.draft_version AS "draftVersion",
    d.administrative_updated_at AS "administrativeUpdatedAt",
    d.generation_status AS "generationStatus",
    d.mathematical_status AS "mathematicalStatus",
    d.generation_mode AS mode,
    d.generated_at AS "generatedAt",
    d.saved_at AS "savedAt",
    d.last_certified_phase AS "lastCertifiedPhase",
    d.contract_version AS "contractVersion",
    d.is_fictitious AS "isFictitious",
    d.uses_empty_history AS "usesEmptyHistory",
    d.period_count AS "periodCount",
    (
      SELECT decision
      FROM duty_roster_draft_experimental_decisions experimental_decision
      WHERE experimental_decision.draft_id = d.id
    ) AS "experimentalDecision",
    count(a.id)::integer AS "serviceCount"
  FROM duty_roster_drafts d
  LEFT JOIN portal_auth_users owner ON owner.id = d.created_by
  LEFT JOIN duty_roster_draft_assignments a ON a.draft_id = d.id
`;

type AssignmentInput = Omit<SavedGenerationAssignment, "personnelId"> & {
  personnelId: string | null;
};

type PreparedGeneration = {
  sourceJobId: string;
  kind: SavedGenerationKind;
  startDate: string;
  endDate: string;
  generationStatus: string;
  mathematicalStatus: string;
  mode: "certified" | "operational_provisional";
  generatedAt: string;
  lastCertifiedPhase: number;
  contractVersion: string;
  generationContext: Record<string, unknown>;
  periodCount: number;
  result: SimulationResult | ContinuityReport;
  assignments: AssignmentInput[];
};

type SummaryRow = QueryResultRow & {
  id: string;
  createdBy: string | null;
  ownerLabel: string | null;
  sourceJobId: string;
  resultVersion: number;
  supersedesDraftId: string | null;
  kind: SavedGenerationKind;
  startDate: string;
  endDate: string;
  administrativeStatus: SavedGenerationAdministrativeStatus;
  draftVersion: number;
  administrativeUpdatedAt: Date | string;
  generationStatus: string;
  mathematicalStatus: string;
  mode: "certified" | "operational_provisional";
  generatedAt: Date | string;
  savedAt: Date | string;
  lastCertifiedPhase: number;
  contractVersion: string;
  isFictitious: true;
  usesEmptyHistory: boolean;
  periodCount: number;
  serviceCount: number;
  experimentalDecision: SavedGenerationExperimentalDecision | null;
};

type PreparationQueryRunner = {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: Row[] }>;
};

export class SavedGenerationNotFoundError extends Error {
  constructor() {
    super("O rascunho salvo não foi encontrado.");
    this.name = "SavedGenerationNotFoundError";
  }
}

export class SavedGenerationForbiddenError extends Error {
  constructor() {
    super("Sua conta só pode editar ou decidir sobre gerações próprias.");
    this.name = "SavedGenerationForbiddenError";
  }
}

export class SavedGenerationOwnershipConflictError extends Error {
  constructor() {
    super("A tarefa de geração já está vinculada a outro proprietário.");
    this.name = "SavedGenerationOwnershipConflictError";
  }
}

export class SavedGenerationTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SavedGenerationTransitionError";
  }
}

export class SavedGenerationVersionConflictError extends Error {
  constructor() {
    super("O rascunho foi atualizado por outra operação. Atualize os dados e tente novamente.");
    this.name = "SavedGenerationVersionConflictError";
  }
}

export class SavedGenerationIdempotencyConflictError extends Error {
  constructor() {
    super("A chave idempotente já foi usada para outra operação.");
    this.name = "SavedGenerationIdempotencyConflictError";
  }
}

export class SavedGenerationDecisionConflictError extends Error {
  constructor() {
    super("Já existe uma decisão experimental para este rascunho.");
    this.name = "SavedGenerationDecisionConflictError";
  }
}

export class SavedGenerationDecisionReadinessError extends Error {
  constructor(readonly blockers: string[]) {
    super(
      `A aprovação na simulação está bloqueada: ${blockers.join(" ")}`,
    );
    this.name = "SavedGenerationDecisionReadinessError";
  }
}

export type SavedGenerationTransitionInput = {
  id: string;
  canManageAll: boolean;
  toStatus: SavedGenerationAdministrativeStatus;
  expectedVersion: number;
  idempotencyKey: string;
  observation: string | null;
  actorId: string;
  actorLabel: string;
};

export type SavedGenerationExperimentalDecisionInput = {
  id: string;
  canManageAll: boolean;
  decision: SavedGenerationExperimentalDecision;
  expectedVersion: number;
  idempotencyKey: string;
  justification: string;
  actorId: string;
  actorLabel: string;
};

export type SavedGenerationTransitionResult = {
  draft: SavedGenerationSummary;
  event: SavedGenerationEvent;
  replayed: boolean;
};

export type SavedGenerationExperimentalDecisionResult = {
  draft: SavedGenerationSummary;
  event: SavedGenerationEvent;
  replayed: boolean;
};

export async function persistCompletedGenerationJob(
  job: GenerationJob,
): Promise<{ draft: SavedGenerationSummary; created: boolean }> {
  const createdBy = job.createdBy;
  if (!uuidPattern.test(createdBy)) {
    throw new SavedGenerationTransitionError(
      "A geração precisa ter uma conta proprietária válida.",
    );
  }
  const prepared = prepareGeneration(job);
  const pool = getPersonnelPool();
  let client: PoolClient;

  try {
    client = await pool.connect();
  } catch (error) {
    throwDatabaseError(error);
  }

  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO duty_roster_drafts (
         source_job_id, result_kind, period_start, period_end,
         generation_status, mathematical_status, generation_mode,
         generated_at, last_certified_phase, contract_version, period_count,
         result_payload, generation_context, uses_empty_history, created_by
       ) VALUES (
         $1, $2, $3::date, $4::date, $5, $6, $7, $8::timestamptz, $9, $10, $11,
         $12::jsonb, $13::jsonb, true, $14::uuid
       )
       ON CONFLICT (source_job_id) DO NOTHING
       RETURNING id`,
      [
        prepared.sourceJobId,
        prepared.kind,
        prepared.startDate,
        prepared.endDate,
        prepared.generationStatus,
        prepared.mathematicalStatus,
        prepared.mode,
        prepared.generatedAt,
        prepared.lastCertifiedPhase,
        prepared.contractVersion,
        prepared.periodCount,
        JSON.stringify(prepared.result),
        JSON.stringify(prepared.generationContext),
        createdBy,
      ],
    );

    let draftId: string;
    const created = inserted.rowCount === 1;
    if (created) {
      draftId = inserted.rows[0].id;
      for (const assignment of prepared.assignments) {
        await client.query(
          `INSERT INTO duty_roster_draft_assignments (
             draft_id, period_index, service_date, role, participant_source,
             personnel_id, participant_ref, name_snapshot, rank_snapshot,
             category_snapshot
           ) VALUES (
             $1, $2, $3::date, $4, $5, $6::uuid, $7, $8, $9, $10
           )`,
          [
            draftId,
            assignment.periodIndex,
            assignment.date,
            assignment.role,
            assignment.participantSource,
            assignment.personnelId,
            assignment.participantRef,
            assignment.nameSnapshot,
            assignment.rankSnapshot,
            assignment.categorySnapshot,
          ],
        );
      }
    } else {
      const existing = await client.query<{
        id: string;
        createdBy: string | null;
      }>(
        `SELECT id, created_by::text AS "createdBy"
         FROM duty_roster_drafts WHERE source_job_id = $1`,
        [prepared.sourceJobId],
      );
      if (existing.rowCount !== 1) {
        throw new Error("A idempotência do rascunho não pôde ser confirmada.");
      }
      draftId = existing.rows[0].id;
      if (existing.rows[0].createdBy !== createdBy) {
        throw new SavedGenerationOwnershipConflictError();
      }
    }

    const draft = await selectSummary(client, draftId, createdBy, false);
    await client.query("COMMIT");
    transactionStarted = false;
    return { draft, created };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Falha ao reverter transação de rascunho de escala:", rollbackError);
      }
    }
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function listSavedGenerations(
  actorId: string,
  canManageAll: boolean,
): Promise<SavedGenerationSummary[]> {
  if (!uuidPattern.test(actorId)) throw new SavedGenerationForbiddenError();
  const pool = getPersonnelPool();
  try {
    const result = await pool.query<SummaryRow>(
      `${summarySelect}
       GROUP BY d.id, owner.name, owner.email
       ORDER BY d.saved_at DESC, d.id
       LIMIT 100`,
    );
    return result.rows.map((row) =>
      toSummary(row, canManageAll || row.createdBy === actorId),
    );
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function getSavedGeneration(
  id: string,
  actorId: string,
  canManageAll: boolean,
): Promise<SavedGenerationDetail> {
  if (!uuidPattern.test(id)) {
    throw new SavedGenerationNotFoundError();
  }
  if (!uuidPattern.test(actorId)) throw new SavedGenerationForbiddenError();
  const pool = getPersonnelPool();
  try {
    const summaryResult = await pool.query<
      SummaryRow & {
        result: unknown;
        generationContext: unknown;
      }
    >(
      `SELECT
         d.id,
         d.created_by::text AS "createdBy",
         owner.name || ' (' || owner.email || ')' AS "ownerLabel",
         d.source_job_id AS "sourceJobId",
         d.result_version AS "resultVersion",
         d.supersedes_draft_id AS "supersedesDraftId",
         d.result_kind AS kind,
         d.period_start::text AS "startDate",
         d.period_end::text AS "endDate",
         d.administrative_status AS "administrativeStatus",
         d.draft_version AS "draftVersion",
         d.administrative_updated_at AS "administrativeUpdatedAt",
         d.generation_status AS "generationStatus",
         d.mathematical_status AS "mathematicalStatus",
         d.generation_mode AS mode,
         d.generated_at AS "generatedAt",
         d.saved_at AS "savedAt",
         d.last_certified_phase AS "lastCertifiedPhase",
         d.contract_version AS "contractVersion",
         d.is_fictitious AS "isFictitious",
         d.uses_empty_history AS "usesEmptyHistory",
         d.period_count AS "periodCount",
         (
           SELECT decision
           FROM duty_roster_draft_experimental_decisions experimental_decision
           WHERE experimental_decision.draft_id = d.id
         ) AS "experimentalDecision",
         count(a.id)::integer AS "serviceCount",
         d.result_payload AS result,
         d.generation_context AS "generationContext"
       FROM duty_roster_drafts d
       LEFT JOIN portal_auth_users owner ON owner.id = d.created_by
       LEFT JOIN duty_roster_draft_assignments a ON a.draft_id = d.id
       WHERE d.id = $1
       GROUP BY d.id, owner.name, owner.email`,
      [id],
    );
    if (summaryResult.rowCount !== 1) {
      throw new SavedGenerationNotFoundError();
    }

    const summary = toSummary(
      summaryResult.rows[0],
      canManageAll || summaryResult.rows[0].createdBy === actorId,
    );
    const assignmentsResult = await pool.query<
      QueryResultRow & SavedGenerationAssignment
    >(
      `SELECT
         period_index AS "periodIndex",
         service_date::text AS date,
         role,
         participant_source AS "participantSource",
         personnel_id AS "personnelId",
         participant_ref AS "participantRef",
         name_snapshot AS "nameSnapshot",
         rank_snapshot AS "rankSnapshot",
         category_snapshot AS "categorySnapshot"
       FROM duty_roster_draft_assignments
       WHERE draft_id = $1
       ORDER BY period_index, service_date, role`,
      [id],
    );
    const assignments = assignmentsResult.rows;
    if (assignments.length !== summary.serviceCount) {
      throw new Error("As designações salvas não correspondem ao resultado.");
    }
    const generationContext = summaryResult.rows[0].generationContext;
    if (!isRecord(generationContext)) {
      throw new Error("O contexto original da geração está inválido.");
    }
    const detail: SavedGenerationDetail =
      summary.kind === "scale"
        ? {
        ...summary,
        kind: "scale",
        result: parseSavedResult(
          summary.sourceJobId,
          "scale",
          summaryResult.rows[0].result,
        ),
        assignments,
        generationContext,
        preparation: emptyPreparation(summary.usesEmptyHistory),
      }
        : {
        ...summary,
        kind: "continuity",
        result: parseSavedResult(
          summary.sourceJobId,
          "continuity",
          summaryResult.rows[0].result,
        ),
        assignments,
        generationContext,
        preparation: emptyPreparation(summary.usesEmptyHistory),
      };
    const preparation = await buildPublicationPreparation(detail, pool);
    return { ...detail, preparation };
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function listSavedGenerationEvents(
  id: string,
): Promise<SavedGenerationEvent[]> {
  if (!uuidPattern.test(id)) {
    throw new SavedGenerationNotFoundError();
  }
  const pool = getPersonnelPool();
  try {
    const draft = await pool.query(
      "SELECT 1 FROM duty_roster_drafts WHERE id = $1",
      [id],
    );
    if (draft.rowCount !== 1) throw new SavedGenerationNotFoundError();
    const result = await pool.query<EventRow>(
      `SELECT
         id,
         draft_id AS "draftId",
         event_type AS "eventType",
         previous_status AS "previousStatus",
         new_status AS "newStatus",
         expected_version AS "expectedVersion",
         resulting_version AS "resultingVersion",
         idempotency_key AS "idempotencyKey",
         observation,
         actor_kind AS "actorKind",
         actor_id AS "actorId",
         actor_label AS "actorLabel",
         NULL::text AS decision,
         NULL::jsonb AS "readinessSnapshot",
         occurred_at AS "occurredAt"
       FROM duty_roster_draft_events
       WHERE draft_id = $1
       UNION ALL
       SELECT
         id,
         draft_id AS "draftId",
         'experimental_decision'::text AS "eventType",
         NULL::text AS "previousStatus",
         NULL::text AS "newStatus",
         draft_version AS "expectedVersion",
         draft_version AS "resultingVersion",
         idempotency_key AS "idempotencyKey",
         justification AS observation,
         'authenticated'::text AS "actorKind",
         actor_id AS "actorId",
         actor_label AS "actorLabel",
         decision,
         readiness_snapshot AS "readinessSnapshot",
         occurred_at AS "occurredAt"
       FROM duty_roster_draft_experimental_decisions
       WHERE draft_id = $1
       ORDER BY "occurredAt", id`,
      [id],
    );
    return result.rows.map(toEvent);
  } catch (error) {
    throwDatabaseError(error);
  }
}

export async function transitionSavedGeneration(
  input: SavedGenerationTransitionInput,
): Promise<SavedGenerationTransitionResult> {
  if (!uuidPattern.test(input.id) || !uuidPattern.test(input.idempotencyKey)) {
    throw new SavedGenerationNotFoundError();
  }
  const actorLabel = input.actorLabel.trim();
  if (!uuidPattern.test(input.actorId) || !actorLabel || actorLabel.length > 500) {
    throw new SavedGenerationTransitionError(
      "A identidade autenticada não pôde ser registrada.",
    );
  }

  const snapshot = await getSavedGeneration(
    input.id,
    input.actorId,
    input.canManageAll,
  );
  if (
    input.toStatus !== "archived" &&
    !snapshot.preparation.snapshotIntegrity
  ) {
    throw new SavedGenerationTransitionError(
      "O snapshot salvo não corresponde às designações; a revisão foi bloqueada.",
    );
  }

  const pool = getPersonnelPool();
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (error) {
    throwDatabaseError(error);
  }

  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const currentResult = await client.query<{
      administrativeStatus: SavedGenerationAdministrativeStatus;
      draftVersion: number;
      createdBy: string | null;
    }>(
      `SELECT
         administrative_status AS "administrativeStatus",
         draft_version AS "draftVersion",
         created_by::text AS "createdBy"
       FROM duty_roster_drafts
       WHERE id = $1
       FOR UPDATE`,
      [input.id],
    );
    if (currentResult.rowCount !== 1) {
      throw new SavedGenerationNotFoundError();
    }
    if (
      !input.canManageAll &&
      currentResult.rows[0].createdBy !== input.actorId
    ) {
      throw new SavedGenerationForbiddenError();
    }

    const replay = await client.query<EventRow>(
      `SELECT
         id,
         draft_id AS "draftId",
         event_type AS "eventType",
         previous_status AS "previousStatus",
         new_status AS "newStatus",
         expected_version AS "expectedVersion",
         resulting_version AS "resultingVersion",
         idempotency_key AS "idempotencyKey",
         observation,
         actor_kind AS "actorKind",
         actor_id AS "actorId",
         actor_label AS "actorLabel",
         NULL::text AS decision,
         NULL::jsonb AS "readinessSnapshot",
         occurred_at AS "occurredAt"
       FROM duty_roster_draft_events
       WHERE draft_id = $1 AND idempotency_key = $2`,
      [input.id, input.idempotencyKey],
    );
    if (replay.rowCount === 1) {
      const event = toEvent(replay.rows[0]);
      if (
        event.newStatus !== input.toStatus ||
        event.expectedVersion !== input.expectedVersion ||
        event.observation !== input.observation ||
        event.actorId !== input.actorId ||
        event.actorLabel !== actorLabel
      ) {
        throw new SavedGenerationIdempotencyConflictError();
      }
      const draft = await selectSummary(
        client,
        input.id,
        input.actorId,
        input.canManageAll,
      );
      await client.query("COMMIT");
      transactionStarted = false;
      return { draft, event, replayed: true };
    }

    const current = currentResult.rows[0];
    if (current.draftVersion !== input.expectedVersion) {
      throw new SavedGenerationVersionConflictError();
    }
    if (!isAllowedTransition(current.administrativeStatus, input.toStatus)) {
      throw new SavedGenerationTransitionError(
        `Não é permitida a transição de ${current.administrativeStatus} para ${input.toStatus}.`,
      );
    }

    const updated = await client.query(
      `UPDATE duty_roster_drafts
       SET administrative_status = $2,
           draft_version = draft_version + 1,
           administrative_updated_at = now()
       WHERE id = $1 AND draft_version = $3`,
      [input.id, input.toStatus, input.expectedVersion],
    );
    if (updated.rowCount !== 1) {
      throw new SavedGenerationVersionConflictError();
    }

    const eventResult = await client.query<EventRow>(
      `INSERT INTO duty_roster_draft_events (
         draft_id,
         event_type,
         previous_status,
         new_status,
         expected_version,
         resulting_version,
         idempotency_key,
         observation,
         actor_kind,
         actor_id,
         actor_label
       ) VALUES ($1, 'status_transition', $2, $3, $4, $5, $6, $7,
                 'authenticated', $8::uuid, $9)
       RETURNING
         id,
         draft_id AS "draftId",
         event_type AS "eventType",
         previous_status AS "previousStatus",
         new_status AS "newStatus",
         expected_version AS "expectedVersion",
         resulting_version AS "resultingVersion",
         idempotency_key AS "idempotencyKey",
         observation,
         actor_kind AS "actorKind",
         actor_id AS "actorId",
         actor_label AS "actorLabel",
         NULL::text AS decision,
         NULL::jsonb AS "readinessSnapshot",
         occurred_at AS "occurredAt"`,
      [
        input.id,
        current.administrativeStatus,
        input.toStatus,
        input.expectedVersion,
        input.expectedVersion + 1,
        input.idempotencyKey,
        input.observation,
        input.actorId,
        actorLabel,
      ],
    );
    const draft = await selectSummary(
      client,
      input.id,
      input.actorId,
      input.canManageAll,
    );
    await client.query("COMMIT");
    transactionStarted = false;
    return {
      draft,
      event: toEvent(eventResult.rows[0]),
      replayed: false,
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Falha ao reverter transição administrativa:", rollbackError);
      }
    }
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

export async function decideSavedGenerationExperimentally(
  input: SavedGenerationExperimentalDecisionInput,
): Promise<SavedGenerationExperimentalDecisionResult> {
  if (
    !uuidPattern.test(input.id) ||
    !uuidPattern.test(input.idempotencyKey) ||
    (input.decision !== "approved" && input.decision !== "rejected")
  ) {
    throw new SavedGenerationNotFoundError();
  }
  const actorLabel = input.actorLabel.trim();
  const justification = input.justification.trim();
  if (
    !uuidPattern.test(input.actorId) ||
    !actorLabel ||
    actorLabel.length > 500 ||
    justification.length < 10 ||
    justification.length > 1000
  ) {
    throw new SavedGenerationTransitionError(
      "Informe uma justificativa de 10 a 1000 caracteres e uma identidade autenticada válida.",
    );
  }

  const initialDetail = await getSavedGeneration(
    input.id,
    input.actorId,
    input.canManageAll,
  );
  const pool = getPersonnelPool();
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (error) {
    throwDatabaseError(error);
  }

  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const currentResult = await client.query<{
      administrativeStatus: SavedGenerationAdministrativeStatus;
      draftVersion: number;
      createdBy: string | null;
    }>(
      `SELECT
         administrative_status AS "administrativeStatus",
         draft_version AS "draftVersion",
         created_by::text AS "createdBy"
       FROM duty_roster_drafts
       WHERE id = $1
       FOR UPDATE`,
      [input.id],
    );
    if (currentResult.rowCount !== 1) {
      throw new SavedGenerationNotFoundError();
    }
    if (
      !input.canManageAll &&
      currentResult.rows[0].createdBy !== input.actorId
    ) {
      throw new SavedGenerationForbiddenError();
    }

    const existingResult = await client.query<DecisionRow>(
      `SELECT
         id,
         draft_id AS "draftId",
         decision,
         draft_version AS "draftVersion",
         result_version AS "resultVersion",
         idempotency_key AS "idempotencyKey",
         justification,
         actor_id AS "actorId",
         actor_label AS "actorLabel",
         readiness_snapshot AS "readinessSnapshot",
         occurred_at AS "occurredAt"
       FROM duty_roster_draft_experimental_decisions
       WHERE draft_id = $1`,
      [input.id],
    );
    if (existingResult.rowCount === 1) {
      const existing = existingResult.rows[0];
      if (existing.idempotencyKey !== input.idempotencyKey) {
        throw new SavedGenerationDecisionConflictError();
      }
      if (
        existing.decision !== input.decision ||
        existing.draftVersion !== input.expectedVersion ||
        existing.justification !== justification ||
        existing.actorId !== input.actorId ||
        existing.actorLabel !== actorLabel
      ) {
        throw new SavedGenerationIdempotencyConflictError();
      }
      const draft = await selectSummary(
        client,
        input.id,
        input.actorId,
        input.canManageAll,
      );
      await client.query("COMMIT");
      transactionStarted = false;
      return {
        draft,
        event: decisionToEvent(existing),
        replayed: true,
      };
    }

    const current = currentResult.rows[0];
    if (current.draftVersion !== input.expectedVersion) {
      throw new SavedGenerationVersionConflictError();
    }
    if (current.administrativeStatus !== "awaiting_approval") {
      throw new SavedGenerationTransitionError(
        "A decisão experimental só pode ser registrada quando o rascunho aguarda decisão.",
      );
    }

    const personnelIds = [
      ...new Set(
        initialDetail.assignments.flatMap((assignment) =>
          assignment.participantSource === "personnel" &&
          assignment.personnelId !== null
            ? [assignment.personnelId]
            : [],
        ),
      ),
    ];
    if (personnelIds.length) {
      await client.query(
        "SELECT id FROM personnel WHERE id = ANY($1::uuid[]) FOR UPDATE",
        [personnelIds],
      );
      await client.query(
        `SELECT id FROM personnel_eligibility_history
         WHERE personnel_id = ANY($1::uuid[])
         FOR UPDATE`,
        [personnelIds],
      );
      await client.query(
        `SELECT id FROM personnel_unavailabilities
         WHERE personnel_id = ANY($1::uuid[])
         FOR UPDATE`,
        [personnelIds],
      );
    }

    const detail = {
      ...initialDetail,
      preparation: await buildPublicationPreparation(initialDetail, client),
    };
    if (detail.draftVersion !== input.expectedVersion) {
      throw new SavedGenerationVersionConflictError();
    }
    if (
      input.decision === "approved" &&
      !detail.preparation.experimentalApprovalReady
    ) {
      throw new SavedGenerationDecisionReadinessError(
        detail.preparation.experimentalApprovalBlockers,
      );
    }

    const readinessSnapshot = buildDecisionReadinessSnapshot(detail);
    const inserted = await client.query<DecisionRow>(
      `INSERT INTO duty_roster_draft_experimental_decisions (
         draft_id,
         decision,
         draft_version,
         result_version,
         generation_status,
         mathematical_status,
         idempotency_key,
         justification,
         actor_id,
         actor_label,
         readiness_snapshot
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, $10, $11::jsonb)
       RETURNING
         id,
         draft_id AS "draftId",
         decision,
         draft_version AS "draftVersion",
         result_version AS "resultVersion",
         idempotency_key AS "idempotencyKey",
         justification,
         actor_id AS "actorId",
         actor_label AS "actorLabel",
         readiness_snapshot AS "readinessSnapshot",
         occurred_at AS "occurredAt"`,
      [
        input.id,
        input.decision,
        detail.draftVersion,
        detail.resultVersion,
        detail.generationStatus,
        detail.mathematicalStatus,
        input.idempotencyKey,
        justification,
        input.actorId,
        actorLabel,
        JSON.stringify(readinessSnapshot),
      ],
    );
    const draft = await selectSummary(
      client,
      input.id,
      input.actorId,
      input.canManageAll,
    );
    await client.query("COMMIT");
    transactionStarted = false;
    return {
      draft,
      event: decisionToEvent(inserted.rows[0]),
      replayed: false,
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Falha ao reverter decisão experimental:", rollbackError);
      }
    }
    throwDatabaseError(error);
  } finally {
    client.release();
  }
}

type EventRow = QueryResultRow & Omit<SavedGenerationEvent, "occurredAt"> & {
  occurredAt: Date | string;
};

type DecisionRow = QueryResultRow & {
  id: string;
  draftId: string;
  decision: SavedGenerationExperimentalDecision;
  draftVersion: number;
  resultVersion: number;
  idempotencyKey: string;
  justification: string;
  actorId: string;
  actorLabel: string;
  readinessSnapshot: Record<string, unknown>;
  occurredAt: Date | string;
};

function toEvent(row: EventRow): SavedGenerationEvent {
  return {
    ...row,
    occurredAt: new Date(row.occurredAt).toISOString(),
  };
}

function decisionToEvent(row: DecisionRow): SavedGenerationEvent {
  return {
    id: row.id,
    draftId: row.draftId,
    eventType: "experimental_decision",
    previousStatus: null,
    newStatus: null,
    decision: row.decision,
    expectedVersion: row.draftVersion,
    resultingVersion: row.draftVersion,
    idempotencyKey: row.idempotencyKey,
    observation: row.justification,
    actorKind: "authenticated",
    actorId: row.actorId,
    actorLabel: row.actorLabel,
    occurredAt: new Date(row.occurredAt).toISOString(),
    readinessSnapshot: row.readinessSnapshot,
  };
}

function buildDecisionReadinessSnapshot(detail: SavedGenerationDetail) {
  return {
    schemaVersion: 1,
    resultVersion: detail.resultVersion,
    draftVersion: detail.draftVersion,
    generationStatus: detail.generationStatus,
    mathematicalStatus: detail.mathematicalStatus,
    linkedToCentralRegistry: detail.preparation.linkedToCentralRegistry,
    participantOrigin: detail.preparation.participantOrigin,
    centralRegistryParticipantCount:
      detail.preparation.centralRegistryParticipantCount,
    syntheticParticipantCount: detail.preparation.syntheticParticipantCount,
    experimental: detail.preparation.experimental,
    usesEmptyHistory: detail.preparation.usesEmptyHistory,
    provisional: detail.preparation.provisional,
    snapshotIntegrity: detail.preparation.snapshotIntegrity,
    periodConflictCount: detail.preparation.periodConflictCount,
    restConflictCount: detail.preparation.restConflictCount,
    personnelMayHaveChanged: detail.preparation.personnelMayHaveChanged,
    experimentalApprovalReady:
      detail.preparation.experimentalApprovalReady,
    experimentalApprovalBlockers:
      detail.preparation.experimentalApprovalBlockers,
    historyMayBeStale: detail.preparation.historyMayBeStale,
    publicationEnabled: detail.preparation.publicationEnabled,
  };
}

function isAllowedTransition(
  from: SavedGenerationAdministrativeStatus,
  to: SavedGenerationAdministrativeStatus,
) {
  return (
    (from === "draft" && (to === "in_review" || to === "archived")) ||
    (from === "in_review" &&
      (to === "awaiting_approval" || to === "archived")) ||
    (from === "awaiting_approval" && to === "archived")
  );
}

function emptyPreparation(
  usesEmptyHistory: boolean,
): SavedGenerationPreparation {
  return {
    linkedToCentralRegistry: false,
    experimental: true,
    usesEmptyHistory,
    provisional: true,
    participantOrigin: "none",
    centralRegistryParticipantCount: 0,
    syntheticParticipantCount: 0,
    periodConflictCount: 0,
    restConflictCount: 0,
    snapshotIntegrity: false,
    historyMayBeStale: true,
    personnelMayHaveChanged: false,
    experimentalApprovalReady: false,
    experimentalApprovalBlockers: [
      "O snapshot salvo não pôde ser validado.",
    ],
    publicationEnabled: false,
  };
}

async function buildPublicationPreparation(
  detail: SavedGenerationDetail,
  queryRunner: PreparationQueryRunner,
): Promise<SavedGenerationPreparation> {
  const linkedToCentralRegistry =
    detail.kind === "scale" &&
    detail.assignments.length > 0 &&
    detail.assignments.every(
      (item) =>
        item.participantSource === "personnel" &&
        item.personnelId !== null,
    );
  const centralRegistryParticipants = new Set(
    detail.assignments.flatMap((item) =>
      item.participantSource === "personnel" && item.personnelId !== null
        ? [item.personnelId]
        : [],
    ),
  );
  const syntheticParticipants = new Set(
    detail.assignments
      .filter((item) => item.participantSource === "synthetic")
      .map((item) => item.participantRef),
  );
  const participantOrigin: SavedGenerationParticipantOrigin =
    centralRegistryParticipants.size && syntheticParticipants.size
      ? "mixed"
      : centralRegistryParticipants.size
        ? "central_registry"
        : syntheticParticipants.size
          ? "synthetic"
          : "none";
  const personnelIds = [...centralRegistryParticipants];
  const personnelChanges =
    personnelIds.length > 0
      ? await queryRunner.query<{ count: number }>(
          `SELECT count(*)::integer AS count
           FROM personnel p
           WHERE p.id = ANY($1::uuid[])
             AND (
               p.updated_at > $2::timestamptz
               OR EXISTS (
                 SELECT 1
                 FROM personnel_eligibility_history eligibility
                 WHERE eligibility.personnel_id = p.id
                   AND (
                     eligibility.created_at > $2::timestamptz
                     OR eligibility.cancelled_at > $2::timestamptz
                   )
               )
               OR EXISTS (
                 SELECT 1
                 FROM personnel_unavailabilities unavailability
                 WHERE unavailability.personnel_id = p.id
                   AND (
                     unavailability.created_at > $2::timestamptz
                     OR unavailability.updated_at > $2::timestamptz
                     OR unavailability.cancelled_at > $2::timestamptz
                   )
               )
             )`,
          [personnelIds, detail.generatedAt],
        )
      : null;
  const periodConflicts = detail.assignments.length > 0
    ? await queryRunner.query<{ count: number }>(
        `SELECT count(*)::integer AS count
         FROM duty_roster_drafts other
         WHERE other.id <> $1
           AND other.administrative_status <> 'archived'
           AND other.period_start <= $3::date
           AND other.period_end >= $2::date`,
        [detail.id, detail.startDate, detail.endDate],
      )
    : null;
  const restConflicts = personnelIds.length > 0
    ? await queryRunner.query<{ count: number }>(
        `SELECT count(*)::integer AS count
         FROM duty_roster_draft_assignments current_assignment
         JOIN duty_roster_draft_assignments other_assignment
           ON other_assignment.personnel_id = current_assignment.personnel_id
          AND abs(other_assignment.service_date - current_assignment.service_date) < 4
         JOIN duty_roster_drafts other_draft
           ON other_draft.id = other_assignment.draft_id
         WHERE current_assignment.draft_id = $1
           AND other_draft.id <> $1
           AND other_draft.administrative_status <> 'archived'`,
        [detail.id],
      )
    : null;
  const snapshotIntegrity = isSnapshotIntact(detail);
  const provisional =
    detail.kind === "scale"
      ? detail.result.status !== "FULLY_CERTIFIED_NUMERICALLY" ||
        detail.result.engineStatus !== "OPTIMAL"
      : detail.result.periods.some(
          (period) =>
            period.status !== "CLOSED" ||
            period.resultStatus !== "FULLY_CERTIFIED_NUMERICALLY" ||
            period.engineStatus !== "OPTIMAL",
        );
  const periodConflictCount = periodConflicts?.rows[0].count ?? 0;
  const restConflictCount = restConflicts?.rows[0].count ?? 0;
  const personnelMayHaveChanged =
    (personnelChanges?.rows[0].count ?? 0) > 0;
  const experimental = detail.isFictitious || detail.kind === "continuity";
  const experimentalApprovalBlockers: string[] = [];
  if (!experimental) {
    experimentalApprovalBlockers.push(
      "O registro não está identificado como experimento fictício.",
    );
  }
  if (!snapshotIntegrity) {
    experimentalApprovalBlockers.push(
      "O snapshot original não corresponde às designações salvas.",
    );
  }
  if (periodConflictCount > 0) {
    experimentalApprovalBlockers.push(
      `Há ${periodConflictCount} rascunho(s) com período sobreposto.`,
    );
  }
  if (restConflictCount > 0) {
    experimentalApprovalBlockers.push(
      `Há ${restConflictCount} conflito(s) potencial(is) de descanso.`,
    );
  }
  if (personnelMayHaveChanged) {
    experimentalApprovalBlockers.push(
      "O cadastro de pelo menos um militar foi alterado depois da geração.",
    );
  }

  return {
    linkedToCentralRegistry,
    experimental,
    usesEmptyHistory: detail.usesEmptyHistory,
    provisional,
    participantOrigin,
    centralRegistryParticipantCount: centralRegistryParticipants.size,
    syntheticParticipantCount: syntheticParticipants.size,
    periodConflictCount,
    restConflictCount,
    snapshotIntegrity,
    historyMayBeStale: true,
    personnelMayHaveChanged,
    experimentalApprovalReady: experimentalApprovalBlockers.length === 0,
    experimentalApprovalBlockers,
    publicationEnabled: false,
  };
}

function isSnapshotIntact(detail: SavedGenerationDetail) {
  try {
    const expected =
      detail.kind === "scale"
        ? prepareScale(detail.sourceJobId, detail.generatedAt, detail.result)
            .assignments
        : prepareContinuity(
            detail.sourceJobId,
            detail.generatedAt,
            detail.result,
          ).assignments;
    return (
      JSON.stringify(sortAssignments(expected)) ===
      JSON.stringify(sortAssignments(detail.assignments))
    );
  } catch {
    return false;
  }
}

function sortAssignments(
  assignments: readonly SavedGenerationAssignment[] | readonly AssignmentInput[],
) {
  return [...assignments]
    .map((item) => ({
      periodIndex: item.periodIndex,
      date: item.date,
      role: item.role,
      participantSource: item.participantSource,
      personnelId: item.personnelId,
      participantRef: item.participantRef,
      nameSnapshot: item.nameSnapshot,
      rankSnapshot: item.rankSnapshot,
      categorySnapshot: item.categorySnapshot,
    }))
    .sort(
      (a, b) =>
        a.periodIndex - b.periodIndex ||
        a.date.localeCompare(b.date) ||
        a.role.localeCompare(b.role),
    );
}

function prepareGeneration(job: GenerationJob): PreparedGeneration {
  if (
    job.status !== "completed" ||
    Boolean(job.result) === Boolean(job.historyResult) ||
    !uuidPattern.test(job.id)
  ) {
    throw new Error("A tarefa concluída não contém um resultado recuperável.");
  }
  const generatedAt = validTimestamp(
    job.sourceSnapshotAt ?? job.updatedAt,
  );
  if (job.result) {
    return prepareScale(job.id, generatedAt, job.result);
  }
  return prepareContinuity(job.id, generatedAt, job.historyResult);
}

function prepareScale(
  sourceJobId: string,
  generatedAt: string,
  result: SimulationResult,
): PreparedGeneration {
  if (
    !isUsableSimulationResult(result) ||
    !isValidIsoDate(result.period.startDate) ||
    getSimulationEndDate(result.period.startDate) !== result.period.endDate ||
    result.days.length !== 10
  ) {
    throw new Error("A tarefa não contém uma escala válida de dez dias.");
  }
  const participants = new Map(result.counts.map((item) => [item.id, item]));
  if (
    participants.size !== result.counts.length ||
    result.counts.length === 0 ||
    result.counts.some(
      (item) =>
        !uuidPattern.test(item.id) ||
        !item.name.startsWith("FICTÍCIO ") ||
        !item.rank.trim(),
    )
  ) {
    throw new Error("A escala contém participantes inválidos ou não fictícios.");
  }

  const assignments: AssignmentInput[] = [];
  for (const [index, day] of result.days.entries()) {
    if (day.date !== addIsoDays(result.period.startDate, index)) {
      throw new Error("As datas da escala não estão completas e em ordem.");
    }
    if (day.auxiliary.id === day.driver.id) {
      throw new Error("Um militar não pode ocupar as duas funções no mesmo dia.");
    }
    for (const [role, person] of [
      ["auxiliary", day.auxiliary],
      ["driver", day.driver],
    ] as const) {
      const participant = participants.get(person.id);
      if (
        !participant ||
        participant.name !== person.name ||
        participant.rank !== person.rank ||
        participant.category !== person.category
      ) {
        throw new Error("A designação não corresponde ao participante validado.");
      }
      assignments.push({
        periodIndex: 1,
        date: day.date,
        role,
        participantSource: "personnel",
        personnelId: person.id,
        participantRef: person.id,
        nameSnapshot: person.name,
        rankSnapshot: person.rank,
        categorySnapshot: person.category,
      });
    }
  }

  return {
    sourceJobId,
    kind: "scale",
    startDate: result.period.startDate,
    endDate: result.period.endDate,
    generationStatus: result.status,
    mathematicalStatus: result.engineStatus,
    mode: result.mode,
    generatedAt,
    lastCertifiedPhase: result.lastCertifiedPhase,
    contractVersion: "portal-scale-result-v1",
    generationContext: {
      schemaVersion: 1,
      kind: "scale",
      sourceJobId,
      mode: result.mode,
      startDate: result.period.startDate,
      endDate: result.period.endDate,
      usesEmptyHistory: true,
      historySource: "empty_experimental",
      candidates: result.counts.map(({ id, name, rank, category }) => ({
        id,
        name,
        rank,
        category,
      })),
    },
    periodCount: 1,
    result,
    assignments,
  };
}

function prepareContinuity(
  sourceJobId: string,
  generatedAt: string,
  raw: ContinuityReport | undefined,
): PreparedGeneration {
  if (!raw) {
    throw new Error("A tarefa não contém um relatório de continuidade.");
  }
  const report = parseContinuityReport(raw);
  if (report.members.some((member) => !member.name.startsWith("FICTÍCIO "))) {
    throw new Error("A simulação contém participante que não é fictício.");
  }
  const members = new Map(report.members.map((member) => [member.id, member]));
  const assignments: AssignmentInput[] = report.periods.flatMap((period) =>
    period.services.map((service) => {
      const participant = members.get(service.designatedId);
      if (!participant) {
        throw new Error("A simulação contém designação sem snapshot de participante.");
      }
      return {
        periodIndex: period.index,
        date: service.date,
        role: service.role,
        participantSource: "synthetic",
        personnelId: null,
        participantRef: participant.id,
        nameSnapshot: participant.name,
        rankSnapshot: null,
        categorySnapshot: null,
      };
    }),
  );
  const engineStatuses = new Set(
    report.periods
      .filter((period) => period.status === "CLOSED")
      .map((period) => period.engineStatus),
  );
  const mathematicalStatus =
    report.status === "STOPPED"
      ? "STOPPED"
      : engineStatuses.size === 0
        ? "BLOCKED"
        : engineStatuses.size === 1
          ? [...engineStatuses][0]
          : "MIXED";
  const lastPeriod = report.periods[report.periods.length - 1];

  return {
    sourceJobId,
    kind: "continuity",
    startDate: report.startDate,
    endDate: report.endDate,
    generationStatus: report.status,
    mathematicalStatus,
    mode: report.mode,
    generatedAt,
    lastCertifiedPhase: lastPeriod.lastCertifiedPhase,
    contractVersion: "portal-continuity-report-v1",
    generationContext: {
      schemaVersion: 1,
      kind: "continuity",
      sourceJobId,
      mode: report.mode,
      scenario: report.scenario,
      startDate: report.startDate,
      endDate: report.endDate,
      usesEmptyHistory: true,
      historySource: "empty_experimental",
      initialBalances: report.periods[0].before,
      members: report.members,
    },
    periodCount: report.periods.length,
    result: report,
    assignments,
  };
}

async function selectSummary(
  client: PoolClient,
  id: string,
  actorId: string,
  canManageAll: boolean,
): Promise<SavedGenerationSummary> {
  const result = await client.query<SummaryRow>(
    `${summarySelect}
     WHERE d.id = $1
     GROUP BY d.id, owner.name, owner.email`,
    [id],
  );
  if (result.rowCount !== 1) {
    throw new Error("O rascunho salvo não pôde ser lido após a gravação.");
  }
  return toSummary(
    result.rows[0],
    canManageAll || result.rows[0].createdBy === actorId,
  );
}

function toSummary(
  row: SummaryRow,
  canEdit: boolean,
): SavedGenerationSummary {
  return {
    id: row.id,
    canEdit,
    ownerLabel: row.ownerLabel,
    sourceJobId: row.sourceJobId,
    resultVersion: row.resultVersion,
    supersedesDraftId: row.supersedesDraftId,
    kind: row.kind,
    startDate: row.startDate,
    endDate: row.endDate,
    administrativeStatus: row.administrativeStatus,
    draftVersion: row.draftVersion,
    administrativeUpdatedAt: new Date(row.administrativeUpdatedAt).toISOString(),
    generationStatus: row.generationStatus,
    mathematicalStatus: row.mathematicalStatus,
    mode: row.mode,
    generatedAt: new Date(row.generatedAt).toISOString(),
    savedAt: new Date(row.savedAt).toISOString(),
    lastCertifiedPhase: row.lastCertifiedPhase,
    contractVersion: row.contractVersion,
    isFictitious: true,
    usesEmptyHistory: row.usesEmptyHistory,
    periodCount: row.periodCount,
    serviceCount: row.serviceCount,
    experimentalDecision: row.experimentalDecision,
  };
}

function parseSavedResult(
  sourceJobId: string,
  kind: "scale",
  value: unknown,
): SimulationResult;
function parseSavedResult(
  sourceJobId: string,
  kind: "continuity",
  value: unknown,
): ContinuityReport;
function parseSavedResult(
  sourceJobId: string,
  kind: SavedGenerationKind,
  value: unknown,
): SimulationResult | ContinuityReport {
  const job =
    kind === "scale"
      ? { id: sourceJobId, status: "completed", result: value }
      : { id: sourceJobId, status: "completed", historyResult: value };
  if (!isGenerationJob(job)) {
    throw new Error("O resultado persistido não corresponde ao contrato salvo.");
  }
  return kind === "scale" ? job.result! : job.historyResult!;
}

function validTimestamp(value: string): string {
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new Error("A tarefa contém data de geração inválida.");
  }
  return timestamp.toISOString();
}

function addIsoDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function throwDatabaseError(error: unknown): never {
  if (
    error instanceof DatabaseConfigurationError ||
    error instanceof DatabaseUnavailableError
  ) {
    throw error;
  }
  if (
    isRecord(error) &&
    typeof error.code === "string" &&
    [
      "ECONNREFUSED",
      "ECONNRESET",
      "ETIMEDOUT",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "57P03",
      "08000",
      "08001",
      "08003",
      "08006",
      "53300",
    ].includes(error.code)
  ) {
    throw new DatabaseUnavailableError();
  }
  throw error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
