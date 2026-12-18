import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "pg";
import {
  GET as getSavedGenerationRoute,
  PATCH as transitionSavedGenerationRoute,
} from "@/app/api/admin/scale-generation/saved/[id]/route";
import {
  GET as getSavedGenerationEventsRoute,
} from "@/app/api/admin/scale-generation/saved/[id]/events/route";
import {
  GET as listSavedGenerationsRoute,
  POST as saveGenerationRoute,
} from "@/app/api/admin/scale-generation/saved/route";
import {
  closePersonnelPool,
} from "@/lib/personnel/database";
import { closePortalAuthPool } from "@/lib/auth/config";
import type { GenerationJob } from "@/lib/duty-rosters/generation-jobs";
import {
  listSavedGenerationEvents,
  getSavedGeneration,
  listSavedGenerations,
  persistCompletedGenerationJob,
  SavedGenerationForbiddenError,
  SavedGenerationIdempotencyConflictError,
  SavedGenerationOwnershipConflictError,
  SavedGenerationTransitionError,
  SavedGenerationVersionConflictError,
  transitionSavedGeneration,
} from "@/lib/duty-rosters/saved-generations";
import type { ContinuityReport } from "@/lib/duty-rosters/continuity";
import type {
  SimulationCandidate,
  SimulationResult,
} from "@/lib/duty-rosters/simulation";

test("rascunhos de escala e continuidade persistem isolados e idempotentes", async () => {
  Reflect.set(process.env, "NODE_ENV", "development");
  process.env.ABM_DEV_ADMIN_ENABLED = "true";
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl, "Configure DATABASE_URL em .env.local.");
  const parsedUrl = new URL(databaseUrl);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname));
  assert.equal(parsedUrl.pathname, "/portal_abm_dev");

  const schema = `test_roster_drafts_${randomUUID().replaceAll("-", "")}`;
  const previousOptions = process.env.PGOPTIONS;
  const client = new Client({ connectionString: databaseUrl });
  let createdSchema = false;
  const legacyDraftId = randomUUID();
  const legacyEventId = randomUUID();
  await client.connect();
  try {
    const publicPersonnelCount = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.personnel",
    );
    await client.query(`CREATE SCHEMA "${schema}"`);
    createdSchema = true;
    await client.query(`SET search_path TO "${schema}", public`);
    for (const migration of [
      "0002_shared_personnel.sql",
      "0003_personnel_ranks.sql",
      "0004_experimental_scale_drafts.sql",
      "0005_duty_roster_administration.sql",
    ]) {
      await client.query(
        await readFile(
          new URL(`../../../database/migrations/${migration}`, import.meta.url),
          "utf8",
        ),
      );
    }

    await client.query(
      `INSERT INTO duty_roster_drafts (
         id, source_job_id, result_kind, period_start, period_end,
         generation_status, mathematical_status, generation_mode,
         generated_at, last_certified_phase, contract_version, period_count,
         result_payload, generation_context
       ) VALUES (
         $1::uuid, $2::uuid, 'scale', '1900-01-01', '1900-01-10',
         'COMPLETED', 'FEASIBLE', 'certified', now(), 0, 'test', 1,
         '{}'::jsonb, '{}'::jsonb
       )`,
      [legacyDraftId, randomUUID()],
    );
    await client.query(
      `INSERT INTO duty_roster_draft_events (
         id, draft_id, event_type, previous_status, new_status,
         expected_version, resulting_version, idempotency_key, actor_kind
       ) VALUES (
         $1::uuid, $2::uuid, 'status_transition', 'draft', 'in_review',
         1, 2, $3::uuid, 'development_local'
       )`,
      [legacyEventId, legacyDraftId, randomUUID()],
    );
    await client.query(
      await readFile(
        new URL("../../../database/migrations/0006_portal_authentication.sql", import.meta.url),
        "utf8",
      ),
    );
    await client.query(
      await readFile(
        new URL(
          "../../../database/migrations/0007_experimental_roster_decisions.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await client.query(
      await readFile(
        new URL(
          "../../../database/migrations/0010_phase2_integrity_permissions.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const preservedLegacyEvent = await client.query<{
      actorKind: string;
      actorId: string | null;
      actorLabel: string | null;
    }>(
      `SELECT
         actor_kind AS "actorKind",
         actor_id AS "actorId",
         actor_label AS "actorLabel"
       FROM duty_roster_draft_events
       WHERE id = $1::uuid`,
      [legacyEventId],
    );
    assert.deepEqual(preservedLegacyEvent.rows[0], {
      actorKind: "development_local",
      actorId: null,
      actorLabel: null,
    });

    const actorId = randomUUID();
    const actorLabel = "FICTÍCIO Revisor de integração";
    const otherActorId = randomUUID();
    const administratorId = randomUUID();
    await client.query(
      `INSERT INTO portal_auth_users (id, name, email, role)
       VALUES
         ($1::uuid, 'FICTÍCIO Revisor', $2, 'user'),
         ($3::uuid, 'FICTÍCIO Outro usuário', $4, 'user'),
         ($5::uuid, 'FICTÍCIO Administrador', $6, 'administrator')`,
      [
        actorId,
        `revisor-${actorId}@local.test`,
        otherActorId,
        `outro-${otherActorId}@local.test`,
        administratorId,
        `admin-${administratorId}@local.test`,
      ],
    );

    const candidates = Array.from({ length: 10 }, (_, index) => ({
      id: randomUUID(),
      name: `FICTÍCIO RASCUNHO ${String(index + 1).padStart(2, "0")}`,
      rank: "Cabo",
      category: "enlisted" as const,
      entryDate: "2020-01-01",
      canAuxiliary: true,
      canDriver: true,
      unavailabilities: [],
    }));
    for (const person of candidates) {
      await client.query(
        `INSERT INTO personnel (id, full_name, war_name, rank, entry_date)
         VALUES ($1, $2, $3, $4, $5::date)`,
        [
          person.id,
          `Militar fictício ${person.name}`,
          person.name,
          person.rank,
          person.entryDate,
        ],
      );
    }

    process.env.PGOPTIONS = `-c search_path=${schema},public`;
    const sourceSnapshotAt = "2020-01-01T00:00:00.000Z";
    const scaleJob: GenerationJob = {
      ...makeScaleJob(candidates),
      createdBy: actorId,
      sourceSnapshotAt,
    };
    const savedScale = await persistCompletedGenerationJob(scaleJob);
    assert.equal(savedScale.created, true);
    assert.equal(savedScale.draft.administrativeStatus, "draft");
    assert.equal(savedScale.draft.mathematicalStatus, "FEASIBLE");
    assert.equal(savedScale.draft.lastCertifiedPhase, 2);
    assert.equal(savedScale.draft.serviceCount, 20);
    assert.equal(savedScale.draft.isFictitious, true);

    const duplicateScale = await persistCompletedGenerationJob(scaleJob);
    assert.equal(duplicateScale.created, false);
    assert.equal(duplicateScale.draft.id, savedScale.draft.id);
    const recoveredScale = await getSavedGeneration(
      savedScale.draft.id,
      actorId,
      false,
    );
    assert.equal(recoveredScale.kind, "scale");
    assert.deepEqual(recoveredScale.result, scaleJob.result);
    assert.equal(recoveredScale.assignments.length, 20);
    assert.equal(recoveredScale.assignments[0].personnelId, candidates[0].id);
    assert.equal(
      recoveredScale.assignments[0].nameSnapshot,
      candidates[0].name,
    );
    assert.equal(recoveredScale.assignments[0].rankSnapshot, "Cabo");
    assert.equal(recoveredScale.draftVersion, 1);
    assert.equal(recoveredScale.resultVersion, 1);
    assert.equal(recoveredScale.generatedAt, sourceSnapshotAt);
    assert.equal(recoveredScale.preparation.linkedToCentralRegistry, true);
    assert.equal(recoveredScale.preparation.usesEmptyHistory, true);
    assert.equal(recoveredScale.preparation.snapshotIntegrity, true);
    assert.equal(recoveredScale.preparation.personnelMayHaveChanged, true);
    assert.equal(recoveredScale.preparation.publicationEnabled, false);
    const otherUserDetail = await getSavedGeneration(
      savedScale.draft.id,
      otherActorId,
      false,
    );
    assert.equal(otherUserDetail.canEdit, false);
    const otherUserSummaries = await listSavedGenerations(otherActorId, false);
    assert.equal(
      otherUserSummaries.find(({ id }) => id === savedScale.draft.id)?.canEdit,
      false,
    );
    assert.equal(
      otherUserSummaries.find(({ id }) => id === legacyDraftId)?.canEdit,
      false,
    );
    await assert.rejects(
      () =>
        persistCompletedGenerationJob({
          ...scaleJob,
          createdBy: otherActorId,
        }),
      SavedGenerationOwnershipConflictError,
    );
    await assert.rejects(
      () =>
        transitionSavedGeneration({
          id: savedScale.draft.id,
          canManageAll: false,
          toStatus: "in_review",
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
          observation: "Tentativa fictícia sem propriedade.",
          actorId: otherActorId,
          actorLabel: "FICTÍCIO Outro usuário",
        }),
      SavedGenerationForbiddenError,
    );
    const administratorDetail = await getSavedGeneration(
      savedScale.draft.id,
      administratorId,
      true,
    );
    assert.equal(administratorDetail.canEdit, true);
    const administratorSummaries = await listSavedGenerations(
      administratorId,
      true,
    );
    assert.equal(
      administratorSummaries.find(({ id }) => id === savedScale.draft.id)
        ?.canEdit,
      true,
    );
    assert.equal(
      administratorSummaries.find(({ id }) => id === legacyDraftId)?.canEdit,
      true,
    );
    const legacyOwnerlessSourceId = randomUUID();
    const legacyOwnerlessDraft = await client.query<{ id: string }>(
      `INSERT INTO duty_roster_drafts (
         source_job_id, result_kind, period_start, period_end,
         generation_status, mathematical_status, generation_mode,
         generated_at, saved_at, last_certified_phase, contract_version,
         is_fictitious, period_count, result_payload, administrative_status,
         draft_version, result_version, supersedes_draft_id,
         administrative_updated_at, generation_context, uses_empty_history,
         created_by
       )
       SELECT
         $2::uuid, result_kind, period_start, period_end,
         generation_status, mathematical_status, generation_mode,
         generated_at, saved_at, last_certified_phase, contract_version,
         is_fictitious, period_count, result_payload, 'draft',
         1, 1, NULL, now(),
         jsonb_set(generation_context, '{sourceJobId}', to_jsonb($3::text), true),
         uses_empty_history, NULL
       FROM duty_roster_drafts
       WHERE id = $1::uuid
       RETURNING id::text AS id`,
      [savedScale.draft.id, legacyOwnerlessSourceId, legacyOwnerlessSourceId],
    );
    assert.equal(legacyOwnerlessDraft.rowCount, 1);
    await client.query(
      `INSERT INTO duty_roster_draft_assignments (
         draft_id, period_index, service_date, role, participant_source,
         personnel_id, participant_ref, name_snapshot, rank_snapshot,
         category_snapshot
       )
       SELECT
         $2::uuid, period_index, service_date, role, participant_source,
         personnel_id, participant_ref, name_snapshot, rank_snapshot,
         category_snapshot
       FROM duty_roster_draft_assignments
       WHERE draft_id = $1::uuid`,
      [savedScale.draft.id, legacyOwnerlessDraft.rows[0].id],
    );
    const legacyOwnerlessUserView = await getSavedGeneration(
      legacyOwnerlessDraft.rows[0].id,
      otherActorId,
      false,
    );
    assert.equal(legacyOwnerlessUserView.ownerLabel, null);
    assert.equal(legacyOwnerlessUserView.canEdit, false);
    await assert.rejects(
      () =>
        transitionSavedGeneration({
          id: legacyOwnerlessDraft.rows[0].id,
          canManageAll: false,
          toStatus: "in_review",
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
          observation: "Tentativa fictícia em geração sem proprietário.",
          actorId: otherActorId,
          actorLabel: "FICTÍCIO Outro usuário",
        }),
      SavedGenerationForbiddenError,
    );
    const administratorArchivedLegacyGeneration =
      await transitionSavedGeneration({
        id: legacyOwnerlessDraft.rows[0].id,
        canManageAll: true,
        toStatus: "archived",
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        observation: "Arquivamento fictício de geração histórica.",
        actorId: administratorId,
        actorLabel: "FICTÍCIO Administrador de integração",
      });
    assert.equal(
      administratorArchivedLegacyGeneration.draft.administrativeStatus,
      "archived",
    );

    const continuityJob = makeContinuityJob(actorId);
    const savedContinuity = await persistCompletedGenerationJob(
      continuityJob,
    );
    assert.equal(savedContinuity.created, true);
    assert.equal(savedContinuity.draft.kind, "continuity");
    assert.equal(savedContinuity.draft.mathematicalStatus, "MIXED");
    assert.equal(savedContinuity.draft.periodCount, 3);
    assert.equal(savedContinuity.draft.serviceCount, 60);
    const recoveredContinuity = await getSavedGeneration(
      savedContinuity.draft.id,
      actorId,
      false,
    );
    assert.equal(recoveredContinuity.kind, "continuity");
    assert.deepEqual(recoveredContinuity.result, continuityJob.historyResult);
    assert.deepEqual(
      recoveredContinuity.assignments
        .filter((assignment) => assignment.periodIndex === 2)
        .slice(0, 2)
        .map((assignment) => assignment.date),
      ["2026-11-23", "2026-11-23"],
    );
    assert.equal(
      recoveredContinuity.assignments[0].participantSource,
      "synthetic",
    );
    assert.equal(recoveredContinuity.assignments[0].personnelId, null);
    assert.equal(
      recoveredContinuity.assignments[0].nameSnapshot,
      "FICTÍCIO CONTINUIDADE 01",
    );
    assert.equal(
      recoveredContinuity.preparation.linkedToCentralRegistry,
      false,
    );
    assert.equal(recoveredContinuity.preparation.experimental, true);
    assert.equal(recoveredContinuity.preparation.snapshotIntegrity, true);
    const administratorReviewedOtherUsersGeneration =
      await transitionSavedGeneration({
        id: savedContinuity.draft.id,
        canManageAll: true,
        toStatus: "in_review",
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        observation: "Revisão fictícia administrativa de geração alheia.",
        actorId: administratorId,
        actorLabel: "FICTÍCIO Administrador de integração",
      });
    assert.equal(
      administratorReviewedOtherUsersGeneration.draft.administrativeStatus,
      "in_review",
    );
    assert.equal(
      administratorReviewedOtherUsersGeneration.event.actorId,
      administratorId,
    );

    const auditActor = { actorId, actorLabel };
    await assert.rejects(
      () =>
        transitionSavedGeneration({
          id: savedScale.draft.id,
          canManageAll: false,
          toStatus: "awaiting_approval",
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
          observation: null,
          ...auditActor,
        }),
      SavedGenerationTransitionError,
    );
    const firstTransition = {
      id: savedScale.draft.id,
      canManageAll: false,
      toStatus: "in_review" as const,
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      observation: "Revisão administrativa fictícia.",
      ...auditActor,
    };
    const reviewed = await transitionSavedGeneration(firstTransition);
    assert.equal(reviewed.draft.administrativeStatus, "in_review");
    assert.equal(reviewed.draft.draftVersion, 2);
    assert.equal(reviewed.draft.mathematicalStatus, "FEASIBLE");
    assert.equal(reviewed.event.actorKind, "authenticated");
    assert.equal(reviewed.event.actorId, actorId);
    assert.equal(reviewed.event.actorLabel, actorLabel);
    assert.equal(reviewed.event.resultingVersion, 2);
    const replayed = await transitionSavedGeneration(firstTransition);
    assert.equal(replayed.replayed, true);
    assert.equal(replayed.draft.draftVersion, 2);
    await assert.rejects(
      () =>
        transitionSavedGeneration({
          ...firstTransition,
          observation: "Outra operação com a mesma chave.",
        }),
      SavedGenerationIdempotencyConflictError,
    );

    const concurrent = await Promise.allSettled([
      transitionSavedGeneration({
        id: savedScale.draft.id,
        canManageAll: false,
        toStatus: "awaiting_approval",
        expectedVersion: 2,
        idempotencyKey: randomUUID(),
        observation: null,
        ...auditActor,
      }),
      transitionSavedGeneration({
        id: savedScale.draft.id,
        canManageAll: false,
        toStatus: "awaiting_approval",
        expectedVersion: 2,
        idempotencyKey: randomUUID(),
        observation: null,
        ...auditActor,
      }),
    ]);
    assert.equal(
      concurrent.filter((result) => result.status === "fulfilled").length,
      1,
    );
    const rejectedConcurrent = concurrent.find(
      (result) => result.status === "rejected",
    );
    assert.ok(rejectedConcurrent && rejectedConcurrent.status === "rejected");
    assert.ok(
      rejectedConcurrent.reason instanceof SavedGenerationVersionConflictError,
    );
    const waiting = await getSavedGeneration(
      savedScale.draft.id,
      actorId,
      false,
    );
    assert.equal(waiting.administrativeStatus, "awaiting_approval");
    assert.equal(waiting.mathematicalStatus, "FEASIBLE");
    assert.deepEqual(waiting.result, scaleJob.result);
    assert.deepEqual(waiting.assignments, recoveredScale.assignments);
    const eventsBeforeArchive = await listSavedGenerationEvents(
      savedScale.draft.id,
    );
    assert.equal(eventsBeforeArchive.length, 2);
    assert.equal(
      eventsBeforeArchive.every(
        (event) =>
          event.actorKind === "authenticated" &&
          event.actorId === actorId &&
          event.actorLabel === actorLabel,
      ),
      true,
    );
    const archived = await transitionSavedGeneration({
      id: savedScale.draft.id,
      canManageAll: false,
      toStatus: "archived",
      expectedVersion: 3,
      idempotencyKey: randomUUID(),
      observation: "Arquivamento de teste.",
      ...auditActor,
    });
    assert.equal(archived.draft.administrativeStatus, "archived");
    assert.equal(archived.draft.draftVersion, 4);
    await assert.rejects(
      () =>
        transitionSavedGeneration({
          id: savedScale.draft.id,
          canManageAll: false,
          toStatus: "in_review",
          expectedVersion: 4,
          idempotencyKey: randomUUID(),
          observation: null,
          ...auditActor,
        }),
      SavedGenerationTransitionError,
    );

    const overlappingDraft = await persistCompletedGenerationJob(
      makeScaleJob(candidates, undefined, actorId),
    );
    assert.equal(overlappingDraft.created, true);
    const overlappingSibling = await persistCompletedGenerationJob(
      makeScaleJob(candidates, undefined, actorId),
    );
    const overlappingDetail = await getSavedGeneration(
      overlappingSibling.draft.id,
      actorId,
      false,
    );
    assert.ok(overlappingDetail.preparation.periodConflictCount > 0);
    assert.ok(overlappingDetail.preparation.restConflictCount > 0);

    await assert.rejects(
      client.query(
        `UPDATE duty_roster_drafts
         SET result_payload = '{}'::jsonb
         WHERE id = $1`,
        [savedScale.draft.id],
      ),
      /snapshot original da geração é imutável/,
    );
    await assert.rejects(
      client.query(
        `UPDATE duty_roster_draft_assignments
         SET name_snapshot = 'FICTÍCIO TROCADO'
         WHERE draft_id = $1`,
        [savedScale.draft.id],
      ),
      /designações originais do rascunho são imutáveis/,
    );

    const brokenJob = makeScaleJob(candidates, randomUUID(), actorId);
    await assert.rejects(() =>
      persistCompletedGenerationJob(brokenJob),
    );
    const afterRollback = await listSavedGenerations(actorId, false);
    assert.equal(afterRollback.length, 6);

    const apiList = await listSavedGenerationsRoute(
      new Request("http://127.0.0.1/api/admin/scale-generation/saved", {
        headers: { host: "127.0.0.1:3000" },
      }),
    );
    assert.equal(apiList.status, 401);

    const apiDetail = await getSavedGenerationRoute(
      new Request(
        `http://127.0.0.1/api/admin/scale-generation/saved/${savedContinuity.draft.id}`,
        { headers: { host: "127.0.0.1:3000" } },
      ),
      { params: Promise.resolve({ id: savedContinuity.draft.id }) },
    );
    assert.equal(apiDetail.status, 401);

    const apiEvents = await getSavedGenerationEventsRoute(
      new Request(
        `http://127.0.0.1/api/admin/scale-generation/saved/${savedScale.draft.id}/events`,
        { headers: { host: "127.0.0.1:3000" } },
      ),
      { params: Promise.resolve({ id: savedScale.draft.id }) },
    );
    assert.equal(apiEvents.status, 401);

    const transitionResponse = await transitionSavedGenerationRoute(
      new Request(
        `http://127.0.0.1/api/admin/scale-generation/saved/${savedContinuity.draft.id}`,
        {
          method: "PATCH",
          headers: {
            host: "app.example",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            toStatus: "in_review",
            expectedVersion: 1,
            idempotencyKey: randomUUID(),
          }),
        },
      ),
      { params: Promise.resolve({ id: savedContinuity.draft.id }) },
    );
    assert.equal(transitionResponse.status, 404);

    const arbitraryPayload = await saveGenerationRoute(
      new Request("http://127.0.0.1/api/admin/scale-generation/saved", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          generationJobId: randomUUID(),
          result: continuityJob.historyResult,
        }),
      }),
    );
    assert.equal(arbitraryPayload.status, 401);

    const publicCountAfter = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.personnel",
    );
    assert.equal(
      publicCountAfter.rows[0].count,
      publicPersonnelCount.rows[0].count,
    );
    const officialHistoryTables = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM information_schema.tables
       WHERE table_schema = $1
         AND table_name IN ('official_roster_history', 'justice_ledger')`,
      [schema],
    );
    assert.equal(officialHistoryTables.rows[0].count, "0");
  } finally {
    await closePersonnelPool();
    await closePortalAuthPool();
    if (previousOptions === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = previousOptions;
    if (createdSchema) await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
  }
});

function makeScaleJob(
  candidates: SimulationCandidate[],
  missingAssignedId?: string,
  createdBy = randomUUID(),
): GenerationJob {
  const counts = candidates.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    rank: candidate.rank,
    category: candidate.category,
    auxiliary: 0,
    driver: 0,
    total: 0,
  }));
  if (missingAssignedId) {
    counts.push({
      id: missingAssignedId,
      name: "FICTÍCIO AUSENTE DO SCHEMA",
      rank: "Cabo",
      category: "enlisted",
      auxiliary: 0,
      driver: 0,
      total: 0,
    });
  }
  const countById = new Map(counts.map((count) => [count.id, count]));
  const startDate = "2026-11-13";
  const days = Array.from({ length: 10 }, (_, index) => {
    const date = addDays(startDate, index);
    const auxiliary = candidates[index % 5];
    const driver =
      index === 0 && missingAssignedId
        ? {
            id: missingAssignedId,
            name: "FICTÍCIO AUSENTE DO SCHEMA",
            rank: "Cabo",
            category: "enlisted" as const,
          }
        : candidates[5 + (index % 5)];
    for (const [person, role] of [
      [auxiliary, "auxiliary"],
      [driver, "driver"],
    ] as const) {
      const count = countById.get(person.id);
      assert.ok(count);
      count[role] += 1;
      count.total += 1;
    }
    return {
      date,
      auxiliary: {
        id: auxiliary.id,
        name: auxiliary.name,
        rank: auxiliary.rank,
        category: auxiliary.category,
      },
      driver,
    };
  });
  const result: SimulationResult = {
    status: "PROVISIONAL_VALID_SCALE",
    pocStatus: "L2_CERTIFIED",
    engineStatus: "FEASIBLE",
    mode: "operational_provisional",
    period: { startDate, endDate: addDays(startDate, 9) },
    days,
    counts,
    lastCertifiedPhase: 2,
    phaseStatuses: { total_accumulated: "FEASIBLE" },
    diagnostics: [],
    warnings: ["Resultado fictício de teste."],
    timingsSeconds: { total: 0.1 },
  };
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    createdBy,
    status: "completed",
    createdAt: now,
    updatedAt: now,
    result,
  };
}

function makeContinuityJob(createdBy: string): GenerationJob {
  const startDate = "2026-11-13";
  const members = Array.from({ length: 16 }, (_, index) => ({
    id: `synthetic-${String(index + 1).padStart(2, "0")}`,
    name: `FICTÍCIO CONTINUIDADE ${String(index + 1).padStart(2, "0")}`,
    entryDate: "2020-01-01",
    canAuxiliary: true,
    canDriver: true,
    unavailabilities: [],
  }));
  const services = Array.from({ length: 30 }, (_, dayIndex) => {
    const date = addDays(startDate, dayIndex);
    return [
      {
        slotId: `${date}/auxiliary`,
        date,
        role: "auxiliary" as const,
        designatedId: members[(2 * dayIndex) % 16].id,
        creditId: members[(2 * dayIndex) % 16].id,
        actualId: members[(2 * dayIndex) % 16].id,
      },
      {
        slotId: `${date}/driver`,
        date,
        role: "driver" as const,
        designatedId: members[(2 * dayIndex + 1) % 16].id,
        creditId: members[(2 * dayIndex + 1) % 16].id,
        actualId: members[(2 * dayIndex + 1) % 16].id,
      },
    ];
  }).flat();

  const periods = Array.from({ length: 3 }, (_, index) => {
    const periodIndex = index + 1;
    const priorServices = services.slice(0, index * 20);
    const currentServices = services.slice(index * 20, periodIndex * 20);
    const before = makeBalances(members, index, priorServices);
    const after = makeBalances(
      members,
      periodIndex,
      [...priorServices, ...currentServices],
    );
    return {
      index: periodIndex,
      startDate: addDays(startDate, index * 10),
      endDate: addDays(startDate, index * 10 + 9),
      status: "CLOSED" as const,
      resultStatus:
        index === 2 ? "FULLY_CERTIFIED_NUMERICALLY" : "PROVISIONAL_VALID_SCALE",
      engineStatus: index === 2 ? "OPTIMAL" : "FEASIBLE",
      pocStatus: "CERTIFIED",
      lastCertifiedPhase: index === 2 ? 5 : 2,
      masterSolverTolerance: 1e-8,
      certificationGapTolerance: 0.000001,
      inputHash: index === 0 ? "a".repeat(64) : "b".repeat(63) + index,
      outputHash: "b".repeat(63) + (index + 1),
      before,
      after,
      services: currentServices,
      events: [],
      duplicateCloseIgnored: true,
      diagnostics: [],
    };
  });
  const report: ContinuityReport = {
    schemaVersion: 1,
    simulationOnly: true,
    scenario: "standard",
    mode: "operational_provisional",
    startDate,
    endDate: addDays(startDate, 29),
    status: "COMPLETED",
    closedPeriods: 3,
    periods,
    finalBalances: periods[2].after,
    members,
    elapsedSeconds: 1.25,
  };
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    createdBy,
    status: "completed",
    createdAt: now,
    updatedAt: now,
    historyResult: report,
  };
}

function makeBalances(
  members: ContinuityReport["members"],
  completedPeriods: number,
  services: ContinuityReport["periods"][number]["services"],
) {
  return members.map((member) => {
    const credits = {
      auxiliary: services.filter(
        (service) =>
          service.role === "auxiliary" && service.creditId === member.id,
      ).length,
      driver: services.filter(
        (service) =>
          service.role === "driver" && service.creditId === member.id,
      ).length,
    };
    const executed = {
      auxiliary: services.filter(
        (service) =>
          service.role === "auxiliary" && service.actualId === member.id,
      ).length,
      driver: services.filter(
        (service) =>
          service.role === "driver" && service.actualId === member.id,
      ).length,
    };
    const expected = {
      auxiliary: { numerator: completedPeriods * 5, denominator: 8 },
      driver: { numerator: completedPeriods * 5, denominator: 8 },
      total: { numerator: completedPeriods * 10, denominator: 8 },
    };
    const balance = {
      auxiliary: {
        numerator: credits.auxiliary * 8 - completedPeriods * 5,
        denominator: 8,
      },
      driver: {
        numerator: credits.driver * 8 - completedPeriods * 5,
        denominator: 8,
      },
      total: {
        numerator:
          (credits.auxiliary + credits.driver) * 8 -
          completedPeriods * 10,
        denominator: 8,
      },
    };
    return {
      memberId: member.id,
      name: member.name,
      expected,
      credits: {
        ...credits,
        total: credits.auxiliary + credits.driver,
      },
      executed: {
        ...executed,
        total: executed.auxiliary + executed.driver,
      },
      balance,
    };
  });
}

function addDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
