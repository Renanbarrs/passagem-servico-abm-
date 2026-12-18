import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "pg";
import { GET as getPersonnelOptions } from "@/app/api/personnel/options/route";
import { GET as getScaleGenerationCandidates } from "@/app/api/admin/scale-generation/candidates/route";
import { closePortalAuthPool } from "@/lib/auth/config";
import { closePersonnelPool, getPersonnelPool } from "@/lib/personnel/database";
import { personnelRanks } from "@/lib/personnel/ranks";
import {
  DatabaseUnavailableError,
  EligibilityScheduleConflictError,
  getScaleEligibility,
  listPersonnelOptions,
  savePersonnel,
} from "@/lib/personnel/repository";
import {
  createSimulationCandidates,
  getSimulationEndDate,
  publicSimulationCandidate,
} from "@/lib/duty-rosters/simulation";
import { apiErrorResponse } from "@/lib/personnel/api";
import type { PersonnelInput } from "@/lib/personnel/types";

const operationalToday = "(CURRENT_TIMESTAMP AT TIME ZONE 'America/Belem')::date";

test("cadastro e histórico de habilitações no PostgreSQL", async () => {
  Reflect.set(process.env, "NODE_ENV", "development");
  const url = process.env.DATABASE_URL;
  assert.ok(url, "Configure DATABASE_URL em .env.local.");
  const parsed = new URL(url);
  assert.ok(["postgres:", "postgresql:"].includes(parsed.protocol));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname));
  assert.equal(parsed.pathname, "/portal_abm_dev");

  const schema = `test_personnel_${randomUUID().replaceAll("-", "")}`;
  const previousOptions = process.env.PGOPTIONS;
  const previousAdminFlag = process.env.ABM_DEV_ADMIN_ENABLED;
  const client = new Client({ connectionString: url });
  let created = false;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await client.query(`SET search_path TO "${schema}", public`);
    await client.query(`SET TIME ZONE 'Pacific/Kiritimati'`);
    for (const migration of [
      "0001_service_passages.sql",
      "0002_shared_personnel.sql",
      "0003_personnel_ranks.sql",
      "0004_experimental_scale_drafts.sql",
      "0005_duty_roster_administration.sql",
      "0006_portal_authentication.sql",
      "0007_experimental_roster_decisions.sql",
      "0008_service_passage_drafts.sql",
      "0009_service_passage_finalization.sql",
      "0010_phase2_integrity_permissions.sql",
    ]) {
      await client.query(
        await readFile(new URL(`../../../database/migrations/${migration}`, import.meta.url), "utf8"),
      );
    }
    const ranks = await client.query<{ name: string; category: string }>(
      `SELECT name, category FROM personnel_ranks ORDER BY name`,
    );
    const expectedRanks = Object.entries(personnelRanks).flatMap(([category, names]) =>
      names.map((name) => ({ name, category })),
    );
    assert.deepEqual(
      new Set(ranks.rows.map((row) => `${row.category}:${row.name}`)),
      new Set(expectedRanks.map((row) => `${row.category}:${row.name}`)),
    );

    process.env.PGOPTIONS = `-c search_path=${schema},public -c timezone=Pacific/Kiritimati`;
    const auditActor = {
      id: randomUUID(),
      name: "FICTÍCIO Administrador de integração",
      email: `auditor-${randomUUID()}@local.test`,
      role: "administrator" as const,
    };
    await client.query(
      `INSERT INTO portal_auth_users (id, name, email, role)
       VALUES ($1::uuid, $2, $3, $4)`,
      [auditActor.id, auditActor.name, auditActor.email, auditActor.role],
    );
    const input: PersonnelInput = {
      fullName: "Militar fictício de teste",
      warName: "FICTÍCIO TESTE",
      rank: "Cabo",
      functionalId: null,
      entryDate: "2020-01-01",
      active: true,
      eligibility: { canAuxiliary: true, canDriver: false },
    };
    const createdPerson = await savePersonnel(input, auditActor);
    const ordinaryPerson = await savePersonnel({
      ...input,
      warName: "AUXILIAR TESTE",
    }, auditActor);
    assert.equal(createdPerson.category, "enlisted");
    const createdAuditActor = await client.query<{
      actorId: string;
      actorRole: string;
      actorKind: string;
      actorPersonnelId: string | null;
      actorLabel: string;
    }>(
      `SELECT
         actor_id::text AS "actorId",
         actor_role AS "actorRole",
         actor_kind AS "actorKind",
         actor_personnel_id::text AS "actorPersonnelId",
         actor_label AS "actorLabel"
       FROM personnel_audit_events
       WHERE entity_type = 'personnel'
         AND entity_id = $1::uuid
         AND action = 'created'`,
      [createdPerson.id],
    );
    assert.deepEqual(createdAuditActor.rows[0], {
      actorId: auditActor.id,
      actorRole: "administrator",
      actorKind: "authenticated",
      actorPersonnelId: null,
      actorLabel: `${auditActor.name} (${auditActor.email})`,
    });
    const pool = getPersonnelPool();
    const today = await client.query<{ today: string }>(
      `SELECT (${operationalToday})::text AS today`,
    );
    assert.equal(createdPerson.eligibility?.validFrom, today.rows[0].today);
    const optionDate = today.rows[0].today;
    const allOptions = await listPersonnelOptions({ date: optionDate });
    const auxiliaryOptions = await listPersonnelOptions({
      date: optionDate,
      category: "enlisted",
      eligibility: "auxiliary",
    });
    const driverOptions = await listPersonnelOptions({
      date: optionDate,
      eligibility: "driver",
    });
    const createdOption = allOptions.find(({ id }) => id === createdPerson.id);
    assert.ok(createdOption);
    assert.equal(createdOption.category, "enlisted");
    assert.equal(createdOption.canAuxiliary, true);
    assert.equal("functionalId" in createdOption, false);
    assert.ok(auxiliaryOptions.some(({ id }) => id === createdPerson.id));
    assert.ok(!driverOptions.some(({ id }) => id === createdPerson.id));
    const fictitiousEligibility = await getScaleEligibility(
      optionDate,
      optionDate,
      true,
    );
    assert.ok(
      fictitiousEligibility.some(({ id }) => id === createdPerson.id),
    );
    assert.ok(
      !fictitiousEligibility.some(({ id }) => id === ordinaryPerson.id),
    );
    const simulationCandidateResponse = await getScaleGenerationCandidates(
      new Request(
        `http://127.0.0.1/api/admin/scale-generation/candidates?startDate=${optionDate}`,
        { headers: { host: "127.0.0.1:3000" } },
      ),
    );
    assert.equal(simulationCandidateResponse.status, 401);
    const simulationEndDate = getSimulationEndDate(optionDate);
    const simulationCandidates = createSimulationCandidates(
      await getScaleEligibility(optionDate, simulationEndDate, true),
      optionDate,
      simulationEndDate,
    );
    const simulationCandidate = simulationCandidates.find(
      ({ id }) => id === createdPerson.id,
    );
    assert.ok(simulationCandidate);
    const publicCandidate = publicSimulationCandidate(simulationCandidate);
    assert.deepEqual(
      Object.keys(publicCandidate).sort(),
      [
        "canAuxiliary",
        "canDriver",
        "category",
        "entryDate",
        "id",
        "name",
        "rank",
      ].sort(),
    );
    process.env.ABM_DEV_ADMIN_ENABLED = "true";
    const routeResponse = await getPersonnelOptions(
      new Request(
        `http://127.0.0.1/api/personnel/options?date=${optionDate}&eligibility=auxiliary`,
        { headers: { host: "127.0.0.1:3000" } },
      ),
    );
    assert.equal(routeResponse.status, 401);
    const emptyRouteResponse = await getPersonnelOptions(
      new Request(
        `http://127.0.0.1/api/personnel/options?date=${optionDate}&eligibility=driver`,
        { headers: { host: "127.0.0.1:3000" } },
      ),
    );
    assert.equal(emptyRouteResponse.status, 401);

    const officer = await savePersonnel({
      ...input,
      fullName: "Oficial fictício de teste",
      warName: "OFICIAL TESTE",
      rank: "Major",
      eligibility: { canAuxiliary: false, canDriver: false },
    }, auditActor);
    const officerOptions = await listPersonnelOptions({
      date: optionDate,
      category: "officer",
    });
    assert.ok(officerOptions.some(({ id }) => id === officer.id));
    assert.ok(!auxiliaryOptions.some(({ id }) => id === officer.id));

    const inactivePerson = await savePersonnel({
      ...input,
      fullName: "Militar fictício inativo",
      warName: "INATIVO TESTE",
      active: false,
      eligibility: { canAuxiliary: false, canDriver: false },
    }, auditActor);
    const activeOptions = await listPersonnelOptions({ date: optionDate });
    assert.ok(!activeOptions.some(({ id }) => id === inactivePerson.id));

    await client.query(
      `INSERT INTO personnel_unavailabilities
       (personnel_id, kind, start_date, end_date, administrative_note)
       VALUES ($1, 'vacation', $2::date, $2::date, 'Registro fictício de teste')`,
      [createdPerson.id, optionDate],
    );
    const availableOptions = await listPersonnelOptions({
      date: optionDate,
      eligibility: "auxiliary",
      availableOnDate: true,
    });
    assert.ok(!availableOptions.some(({ id }) => id === createdPerson.id));
    const optionsWithoutAvailabilityFilter = await listPersonnelOptions({
      date: optionDate,
      eligibility: "auxiliary",
    });
    assert.ok(
      optionsWithoutAvailabilityFilter.some(({ id }) => id === createdPerson.id),
    );
    const unavailableResponse = apiErrorResponse(new DatabaseUnavailableError());
    assert.equal(unavailableResponse.status, 503);

    await client.query(
      `UPDATE personnel_eligibility_history SET valid_from = ${operationalToday} - 1
       WHERE personnel_id = $1 AND status = 'active'`,
      [createdPerson.id],
    );

    const updated = await savePersonnel(
      { ...input, rank: "Major" },
      auditActor,
      createdPerson.id,
    );
    assert.equal(updated.category, "officer");
    assert.notEqual(updated.eligibility?.validFrom, today.rows[0].today);
    await savePersonnel(
      { ...input, rank: "Major", eligibility: { canAuxiliary: false, canDriver: false } },
      auditActor,
      createdPerson.id,
    );
    const oldEligibility = await client.query<{ endDate: string }>(
      `SELECT valid_until::text AS "endDate" FROM personnel_eligibility_history
       WHERE personnel_id = $1 AND status = 'active'`,
      [createdPerson.id],
    );
    assert.equal(oldEligibility.rowCount, 1);
    const expectedEnd = await client.query<{ yesterday: string }>(
      `SELECT (${operationalToday} - 1)::text AS yesterday`,
    );
    assert.equal(oldEligibility.rows[0].endDate, expectedEnd.rows[0].yesterday);

    await savePersonnel(
      { ...input, rank: "Major" },
      auditActor,
      createdPerson.id,
    );
    await savePersonnel(
      { ...input, rank: "Major", eligibility: { canAuxiliary: false, canDriver: false } },
      auditActor,
      createdPerson.id,
    );
    const audit = await client.query<{ before: unknown }>(
      `SELECT before_data AS before FROM personnel_audit_events
       WHERE entity_type = 'eligibility' AND jsonb_array_length(before_data) > 0
       ORDER BY created_at DESC LIMIT 1`,
    );
    assert.ok(Array.isArray(audit.rows[0].before));

    const futureEntry = await client.query<{ entryDate: string }>(
      `SELECT (${operationalToday} + 30)::text AS "entryDate"`,
    );
    const futurePerson = await savePersonnel({
      ...input,
      warName: "TESTE FUTURO",
      entryDate: futureEntry.rows[0].entryDate,
    }, auditActor);
    assert.equal(futurePerson.eligibility?.validFrom, futureEntry.rows[0].entryDate);
    const currentOptions = await listPersonnelOptions({ date: today.rows[0].today });
    assert.ok(!currentOptions.some(({ id }) => id === futurePerson.id));
    assert.ok(!(await getScaleEligibility(today.rows[0].today, today.rows[0].today))
      .some((person) => person.id === futurePerson.id));

    await client.query(
      `INSERT INTO personnel_eligibility_history
       (personnel_id, can_auxiliary, can_driver, valid_from)
       VALUES ($1, true, false, ${operationalToday} + 2)`,
      [createdPerson.id],
    );
    await assert.rejects(
      () => savePersonnel(input, auditActor, createdPerson.id),
      EligibilityScheduleConflictError,
    );
    const future = await getScaleEligibility("9999-01-01", "9999-01-02");
    assert.equal(future.find((person) => person.id === createdPerson.id)?.category, "officer");
    await assert.rejects(
      () => pool.query(`UPDATE personnel SET rank = 'Não existente' WHERE id = $1`, [createdPerson.id]),
      (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "23503",
    );
  } finally {
    await closePersonnelPool();
    await closePortalAuthPool();
    if (previousOptions === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = previousOptions;
    if (previousAdminFlag === undefined) delete process.env.ABM_DEV_ADMIN_ENABLED;
    else process.env.ABM_DEV_ADMIN_ENABLED = previousAdminFlag;
    if (created) await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
  }
});

test("API local exige sessão para consultar opções do cadastro", async () => {
  const previousEnvironment = process.env.NODE_ENV;
  const previousAdminFlag = process.env.ABM_DEV_ADMIN_ENABLED;
  Reflect.set(process.env, "NODE_ENV", "development");
  Reflect.set(process.env, "ABM_DEV_ADMIN_ENABLED", "true");
  try {
    const date = new Date().toISOString().slice(0, 10);
    const response = await getPersonnelOptions(
      new Request(
        `http://127.0.0.1/api/personnel/options?date=${date}`,
        { headers: { host: "127.0.0.1:3000" } },
      ),
    );
    assert.equal(response.status, 401);
    const invalidDateResponse = await getPersonnelOptions(
      new Request(
        "http://127.0.0.1/api/personnel/options?date=invalid",
        { headers: { host: "127.0.0.1:3000" } },
      ),
    );
    assert.equal(invalidDateResponse.status, 401);
    const remoteHostResponse = await getPersonnelOptions(
      new Request(
        `http://192.168.1.10/api/personnel/options?date=${date}`,
        { headers: { host: "192.168.1.10:3000" } },
      ),
    );
    assert.equal(remoteHostResponse.status, 404);
  } finally {
    await closePersonnelPool();
    if (previousEnvironment === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", previousEnvironment);
    if (previousAdminFlag === undefined) delete process.env.ABM_DEV_ADMIN_ENABLED;
    else process.env.ABM_DEV_ADMIN_ENABLED = previousAdminFlag;
  }
});
