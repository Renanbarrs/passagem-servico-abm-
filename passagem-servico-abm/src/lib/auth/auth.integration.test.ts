import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "pg";
import { GET as listAccountsRoute, POST as createAccountRoute } from "@/app/api/admin/accounts/route";
import { PATCH as updateAccountRoute } from "@/app/api/admin/accounts/[id]/route";
import {
  GET as getPersonnelOptionsRoute,
} from "@/app/api/personnel/options/route";
import {
  GET as listPersonnelRoute,
  POST as createPersonnelRoute,
} from "@/app/api/admin/personnel/route";
import {
  GET as listUnavailabilitiesRoute,
  POST as createUnavailabilityRoute,
} from "@/app/api/admin/unavailabilities/route";
import { POST as startGenerationRoute } from "@/app/api/admin/scale-generation/jobs/route";
import { PATCH as transitionSavedGenerationRoute } from "@/app/api/admin/scale-generation/saved/[id]/route";
import { GET as getSavedGenerationRoute } from "@/app/api/admin/scale-generation/saved/[id]/route";
import { POST as decideSavedGenerationRoute } from "@/app/api/admin/scale-generation/saved/[id]/decision/route";
import { GET as listSavedEventsRoute } from "@/app/api/admin/scale-generation/saved/[id]/events/route";
import {
  GET as listServicePassageDraftsRoute,
  POST as createServicePassageDraftRoute,
} from "@/app/api/service-passages/drafts/route";
import {
  GET as getServicePassageDraftRoute,
  PUT as updateServicePassageDraftRoute,
} from "@/app/api/service-passages/drafts/[id]/route";
import {
  POST as finalizeServicePassageDraftRoute,
} from "@/app/api/service-passages/drafts/[id]/finalize/route";
import { GET as listServicePassageHistoryRoute } from "@/app/api/service-passages/history/route";
import { closePortalAuthPool, createPortalAuth } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth";
import { closePersonnelPool } from "@/lib/personnel/database";
import {
  getSavedGeneration,
  persistCompletedGenerationJob,
} from "@/lib/duty-rosters/saved-generations";
import { listFinalizedServicePassages } from "@/lib/passage/drafts";
import { makeFictitiousScaleJob } from "@/lib/duty-rosters/test-fixtures";
import type { SimulationCandidate } from "@/lib/duty-rosters/simulation";
import { portalPermissions } from "@/lib/auth/permissions";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  toServicePassageDraftRequestData,
  type ServicePassageDraftData,
} from "@/lib/passage/draft-types";

test("autenticação local, contas, permissões e auditoria usam sessões persistidas", async () => {
  const previousNodeEnvironment = process.env.NODE_ENV;
  const previousAdminFlag = process.env.ABM_DEV_ADMIN_ENABLED;
  const previousOptions = process.env.PGOPTIONS;
  Reflect.set(process.env, "NODE_ENV", "development");
  process.env.ABM_DEV_ADMIN_ENABLED = "true";

  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl, "Configure DATABASE_URL em .env.local.");
  const parsedUrl = new URL(databaseUrl);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname));
  assert.equal(parsedUrl.pathname, "/portal_abm_dev");

  const schema = `test_auth_${randomUUID().replaceAll("-", "")}`;
  const client = new Client({ connectionString: databaseUrl });
  let createdSchema = false;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    createdSchema = true;
    await client.query(`SET search_path TO "${schema}", public`);
    const publicPassageCountBefore = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.service_passages",
    );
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
    ]) {
      await client.query(
        await readFile(
          new URL(`../../../database/migrations/${migration}`, import.meta.url),
          "utf8",
        ),
      );
    }
    const phase2Migration = await readFile(
      new URL(
        "../../../database/migrations/0010_phase2_integrity_permissions.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const invalidRoleUserId = randomUUID();
    await client.query(
      "ALTER TABLE portal_auth_users DROP CONSTRAINT portal_auth_users_role_check",
    );
    await client.query(
      `INSERT INTO portal_auth_users (id, name, email, role)
       VALUES ($1::uuid, 'FICTÍCIO Perfil inesperado', $2, 'unexpected_role')`,
      [invalidRoleUserId, `invalido-${invalidRoleUserId}@local.test`],
    );
    await client.query(
      `ALTER TABLE portal_auth_users
       ADD CONSTRAINT portal_auth_users_role_check
       CHECK (role IN ('portal_admin', 'scale_manager', 'viewer')) NOT VALID`,
    );
    await client.query("BEGIN");
    await assert.rejects(
      () => client.query(phase2Migration),
      /portal_auth_users_role_check|check constraint/i,
    );
    await client.query("ROLLBACK");
    await client.query(
      "UPDATE portal_auth_users SET role = 'viewer' WHERE id = $1::uuid",
      [invalidRoleUserId],
    );
    await client.query(
      "ALTER TABLE portal_auth_users VALIDATE CONSTRAINT portal_auth_users_role_check",
    );

    const legacyAccounts = [
      { id: randomUUID(), role: "portal_admin", expectedRole: "administrator" },
      { id: randomUUID(), role: "scale_manager", expectedRole: "user" },
      { id: randomUUID(), role: "viewer", expectedRole: "user" },
    ];
    const legacyLinkedPersonnelId = randomUUID();
    await client.query(
      `INSERT INTO personnel (id, full_name, war_name, rank, entry_date)
       VALUES ($1::uuid, 'Militar fictício vinculado legado',
               'FICTÍCIO VÍNCULO LEGADO', 'Cabo', '2020-01-01')`,
      [legacyLinkedPersonnelId],
    );
    await client.query(
      `INSERT INTO portal_auth_users (id, name, email, role)
       VALUES
         ($1::uuid, 'FICTÍCIO Perfil legado 1', $2, $3),
         ($4::uuid, 'FICTÍCIO Perfil legado 2', $5, $6),
         ($7::uuid, 'FICTÍCIO Perfil legado 3', $8, $9)`,
      [
        legacyAccounts[0].id,
        `legado-${legacyAccounts[0].id}@local.test`,
        legacyAccounts[0].role,
        legacyAccounts[1].id,
        `legado-${legacyAccounts[1].id}@local.test`,
        legacyAccounts[1].role,
        legacyAccounts[2].id,
        `legado-${legacyAccounts[2].id}@local.test`,
        legacyAccounts[2].role,
      ],
    );
    await client.query(
      `INSERT INTO portal_account_personnel_links (user_id, personnel_id)
       VALUES ($1::uuid, $2::uuid)`,
      [legacyAccounts[1].id, legacyLinkedPersonnelId],
    );
    await client.query(
      `INSERT INTO portal_account_personnel_links (user_id, personnel_id)
       VALUES ($1::uuid, $2::uuid)`,
      [legacyAccounts[0].id, legacyLinkedPersonnelId],
    );
    await client.query("BEGIN");
    await assert.rejects(
      () => client.query(phase2Migration),
      /Há militares vinculados a mais de uma conta/i,
    );
    await client.query("ROLLBACK");
    await client.query(
      "DELETE FROM portal_account_personnel_links WHERE user_id = $1::uuid",
      [legacyAccounts[0].id],
    );
    await client.query(phase2Migration);
    const migratedRoles = await client.query<{
      id: string;
      role: string;
    }>(
      `SELECT id::text AS id, role
       FROM portal_auth_users
       WHERE id = ANY($1::uuid[])
       ORDER BY id`,
      [legacyAccounts.map(({ id }) => id)],
    );
    assert.deepEqual(
      migratedRoles.rows.map(({ id, role }) => ({
        id,
        role,
      })).sort((left, right) => left.id.localeCompare(right.id)),
      legacyAccounts
        .map(({ id, expectedRole }) => ({ id, role: expectedRole }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    );
    const preservedLegacyLink = await client.query<{
      userId: string;
      personnelId: string;
    }>(
      `SELECT user_id::text AS "userId", personnel_id::text AS "personnelId"
       FROM portal_account_personnel_links
       WHERE user_id = $1::uuid`,
      [legacyAccounts[1].id],
    );
    assert.deepEqual(preservedLegacyLink.rows, [
      {
        userId: legacyAccounts[1].id,
        personnelId: legacyLinkedPersonnelId,
      },
    ]);
    await client.query(
      "DELETE FROM portal_account_personnel_links WHERE user_id = ANY($1::uuid[])",
      [legacyAccounts.map(({ id }) => id)],
    );
    await client.query(
      "DELETE FROM portal_auth_users WHERE id = ANY($1::uuid[])",
      [[...legacyAccounts.map(({ id }) => id), invalidRoleUserId]],
    );
    await client.query(
      "DELETE FROM personnel WHERE id = $1::uuid",
      [legacyLinkedPersonnelId],
    );

    process.env.PGOPTIONS = `-c search_path=${schema},public`;
    const personnelId = randomUUID();
    await client.query(
      `INSERT INTO personnel (id, full_name, war_name, rank, entry_date)
       VALUES ($1::uuid, 'Militar fictício de autenticação',
               'FICTÍCIO ETAPA14', 'Cabo', '2020-01-01')`,
      [personnelId],
    );
    await client.query(
      `INSERT INTO personnel_eligibility_history
         (personnel_id, can_auxiliary, can_driver, valid_from)
       VALUES ($1::uuid, true, true, '2020-01-01')`,
      [personnelId],
    );

    const adminEmail = `admin-${randomUUID()}@local.test`;
    const adminName = "FICTÍCIO Administrador de teste";
    const adminPassword = `A-${randomUUID()}-senha-local`;
    const bootstrapAuth = createPortalAuth({ bootstrap: true });
    const bootstrapResult = await bootstrapAuth.api.signUpEmail({
      body: {
        email: adminEmail,
        name: adminName,
        password: adminPassword,
      },
    });
    const adminId = bootstrapResult.user.id;
    assert.equal(bootstrapResult.user.role, "administrator");
    await client.query(
      `INSERT INTO portal_account_audit_events (
         target_user_id, action, actor_kind, actor_label,
         before_data, after_data
       ) VALUES (
         $1::uuid, 'created', 'system', 'system:bootstrap', NULL,
         $2::jsonb
       )`,
      [
        adminId,
        JSON.stringify({
          role: "administrator",
          active: true,
          personnelId: null,
        }),
      ],
    );
    const bootstrapAudit = await client.query<{
      actorKind: string;
      actorId: string | null;
      actorPersonnelId: string | null;
      actorRole: string | null;
      actorLabel: string;
    }>(
      `SELECT
         actor_kind AS "actorKind",
         actor_id::text AS "actorId",
         actor_personnel_id::text AS "actorPersonnelId",
         actor_role AS "actorRole",
         actor_label AS "actorLabel"
       FROM portal_account_audit_events
       WHERE target_user_id = $1::uuid`,
      [adminId],
    );
    assert.deepEqual(bootstrapAudit.rows, [
      {
        actorKind: "system",
        actorId: null,
        actorPersonnelId: null,
        actorRole: null,
        actorLabel: "system:bootstrap",
      },
    ]);

    const runtimeAuth = getAuth();
    const publicSignup = await runtimeAuth.handler(
      authRequest("/sign-up/email", {
        method: "POST",
        body: {
          email: `public-${randomUUID()}@local.test`,
          name: "FICTÍCIO Cadastro público bloqueado",
          password: `A-${randomUUID()}-senha-local`,
        },
      }),
    );
    assert.notEqual(publicSignup.status, 200);
    assert.notEqual(publicSignup.status, 201);
    const accountCountAfterSignupAttempt = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM portal_auth_users",
    );
    assert.equal(accountCountAfterSignupAttempt.rows[0].count, "1");

    const invalidLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        body: {
          email: adminEmail,
          password: "senha incorreta de teste",
        },
      }),
    );
    assert.equal(invalidLogin.status, 401);

    const crossOriginLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        origin: "https://attacker.invalid",
        fetchSite: "cross-site",
        body: { email: adminEmail, password: adminPassword },
      }),
    );
    assert.equal(crossOriginLogin.status, 403);

    const firstAdminLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        body: { email: adminEmail, password: adminPassword },
      }),
    );
    assert.equal(firstAdminLogin.status, 200);
    const firstAdminCookie = cookieHeader(firstAdminLogin);
    const cookieAttributes = firstAdminLogin.headers
      .getSetCookie()
      .join(";")
      .toLowerCase();
    assert.match(cookieAttributes, /httponly/);
    assert.match(cookieAttributes, /samesite=lax/);
    const firstAdminSession = await runtimeAuth.api.getSession({
      headers: sessionHeaders(firstAdminCookie),
    });
    assert.equal(firstAdminSession?.user.id, adminId);
    assert.equal(firstAdminSession?.user.role, "administrator");

    const signOutResponse = await runtimeAuth.handler(
      authRequest("/sign-out", {
        method: "POST",
        cookie: firstAdminCookie,
        body: {},
      }),
    );
    assert.equal(signOutResponse.status, 200);
    assert.equal(
      await runtimeAuth.api.getSession({
        headers: sessionHeaders(firstAdminCookie),
      }),
      null,
    );

    const adminLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        body: { email: adminEmail, password: adminPassword },
      }),
    );
    assert.equal(adminLogin.status, 200);
    const adminCookie = cookieHeader(adminLogin);
    const adminHeaders = sessionHeaders(adminCookie);

    const noSessionAccounts = await listAccountsRoute(
      localApiRequest("/api/admin/accounts"),
    );
    assert.equal(noSessionAccounts.status, 401);
    const noSessionGeneration = await startGenerationRoute(
      localApiRequest("/api/admin/scale-generation/jobs", {
        method: "POST",
        body: {},
      }),
    );
    assert.equal(noSessionGeneration.status, 401);
    const noSessionDecision = await decideSavedGenerationRoute(
      localApiRequest("/api/admin/scale-generation/saved/test/decision", {
        method: "POST",
        body: {},
      }),
      { params: Promise.resolve({ id: "invalid" }) },
    );
    assert.equal(noSessionDecision.status, 401);

    const adminAccess = await requirePortalPermission(
      localApiRequest("/api/admin/accounts", { headers: adminHeaders }),
      portalPermissions.accounts.manage,
    );
    assert.ok(!(adminAccess instanceof Response));
    if (adminAccess instanceof Response) return;
    assert.equal(adminAccess.id, adminId);

    const spoofedActorEmail = `ator-adulterado-${randomUUID()}@local.test`;
    const spoofedAccountResponse = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: adminHeaders,
        body: {
          name: "FICTÍCIO Conta com ator adulterado",
          email: spoofedActorEmail,
          password: `A-${randomUUID()}-senha-local`,
          role: "user",
          personnelId: null,
          actorId: randomUUID(),
          actorLabel: "FICTÍCIO Ator escolhido pelo cliente",
        },
      }),
    );
    assert.equal(spoofedAccountResponse.status, 400);
    const spoofedAccountCount = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM portal_auth_users
       WHERE lower(email) = lower($1)`,
      [spoofedActorEmail],
    );
    assert.equal(spoofedAccountCount.rows[0].count, "0");

    const failedCreateEmail = `falha-${randomUUID()}@local.test`;
    await client.query(`
      CREATE FUNCTION fail_portal_account_audit_insert()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'falha de auditoria injetada pelo teste';
      END;
      $$;
      CREATE TRIGGER fail_portal_account_audit_insert
      BEFORE INSERT ON portal_account_audit_events
      FOR EACH ROW EXECUTE FUNCTION fail_portal_account_audit_insert();
    `);
    const compensatedCreateResponse = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: adminHeaders,
        body: {
          name: "FICTÍCIO Conta compensada",
          email: failedCreateEmail,
          password: `F-${randomUUID()}-senha-local`,
          role: "user",
          personnelId: null,
        },
      }),
    );
    assert.equal(compensatedCreateResponse.status, 503);
    const compensatedAccount = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM portal_auth_users
       WHERE lower(email) = lower($1)`,
      [failedCreateEmail],
    );
    assert.equal(compensatedAccount.rows[0].count, "0");
    await client.query(`
      DROP TRIGGER fail_portal_account_audit_insert ON portal_account_audit_events;
      DROP FUNCTION fail_portal_account_audit_insert();
    `);

    const missingPersonnelEmail = `militar-inexistente-${randomUUID()}@local.test`;
    const missingPersonnelAccount = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: adminHeaders,
        body: {
          name: "FICTÍCIO Conta sem militar",
          email: missingPersonnelEmail,
          password: `M-${randomUUID()}-senha-local`,
          role: "user",
          personnelId: randomUUID(),
        },
      }),
    );
    assert.equal(missingPersonnelAccount.status, 400);
    const missingPersonnelUserCount = await client.query<{
      count: string;
    }>(
      `SELECT count(*)::text AS count
       FROM portal_auth_users
       WHERE lower(email) = lower($1)`,
      [missingPersonnelEmail],
    );
    assert.equal(missingPersonnelUserCount.rows[0].count, "0");

    const accountEmail = `user-${randomUUID()}@local.test`;
    const accountPassword = `V-${randomUUID()}-senha-local`;
    const createdAccountResponse = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: adminHeaders,
        body: {
          name: "FICTÍCIO Usuário de consulta",
          email: accountEmail,
          password: accountPassword,
          role: "user",
          personnelId,
        },
      }),
    );
    assert.equal(createdAccountResponse.status, 201);
    const createdAccountBody = (await createdAccountResponse.json()) as {
      data: {
        id: string;
        role: string;
        active: boolean;
        personnelId: string | null;
        personnelName: string | null;
      };
    };
    const userId = createdAccountBody.data.id;
    assert.equal(createdAccountBody.data.role, "user");
    assert.equal(createdAccountBody.data.active, true);
    assert.equal(createdAccountBody.data.personnelId, personnelId);
    assert.equal(createdAccountBody.data.personnelName, "FICTÍCIO ETAPA14");
    const accountCreationAudit = await client.query<{
      targetUserId: string;
      actorId: string;
      actorRole: string;
      actorLabel: string;
      action: string;
      beforeData: unknown;
      afterData: unknown;
    }>(
      `SELECT
         target_user_id::text AS "targetUserId",
         actor_id::text AS "actorId",
         actor_role AS "actorRole",
         actor_label AS "actorLabel",
         action,
         before_data AS "beforeData",
         after_data AS "afterData"
       FROM portal_account_audit_events
       WHERE target_user_id = $1::uuid`,
      [userId],
    );
    assert.deepEqual(accountCreationAudit.rows, [
      {
        targetUserId: userId,
        actorId: adminId,
        actorRole: "administrator",
        actorLabel: `${adminName} (${adminEmail})`,
        action: "created",
        beforeData: null,
        afterData: {
          role: "user",
          active: true,
          personnelId,
        },
      },
    ]);
    const duplicatePersonnelEmail = `duplicado-${randomUUID()}@local.test`;
    const duplicatePersonnelAccount = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: adminHeaders,
        body: {
          name: "FICTÍCIO Vínculo duplicado",
          email: duplicatePersonnelEmail,
          password: `D-${randomUUID()}-senha-local`,
          role: "user",
          personnelId,
        },
      }),
    );
    assert.equal(duplicatePersonnelAccount.status, 409);
    const duplicatePersonnelUserCount = await client.query<{
      count: string;
    }>(
      `SELECT count(*)::text AS count
       FROM portal_auth_users
       WHERE lower(email) = lower($1)`,
      [duplicatePersonnelEmail],
    );
    assert.equal(duplicatePersonnelUserCount.rows[0].count, "0");

    const userLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        body: { email: accountEmail, password: accountPassword },
      }),
    );
    assert.equal(userLogin.status, 200);
    const userCookie = cookieHeader(userLogin);
    const userHeaders = sessionHeaders(userCookie);

    await client.query(`
      CREATE FUNCTION fail_portal_account_update_audit()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.action = 'updated' THEN
          RAISE EXCEPTION 'falha de auditoria injetada pelo teste';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER fail_portal_account_update_audit
      BEFORE INSERT ON portal_account_audit_events
      FOR EACH ROW EXECUTE FUNCTION fail_portal_account_update_audit();
    `);
    const rolledBackAccountUpdate = await updateAccountRoute(
      localApiRequest(`/api/admin/accounts/${userId}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: {
          active: false,
          role: "administrator",
          personnelId: null,
        },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(rolledBackAccountUpdate.status, 503);
    const accountAfterRolledBackUpdate = await client.query<{
      role: string;
      banned: boolean;
    }>(
      `SELECT role, banned
       FROM portal_auth_users
       WHERE id = $1::uuid`,
      [userId],
    );
    assert.deepEqual(accountAfterRolledBackUpdate.rows[0], {
      role: "user",
      banned: false,
    });
    const linkAfterRolledBackUpdate = await client.query<{
      personnelId: string;
    }>(
      `SELECT personnel_id::text AS "personnelId"
       FROM portal_account_personnel_links
       WHERE user_id = $1::uuid`,
      [userId],
    );
    assert.deepEqual(linkAfterRolledBackUpdate.rows, [{ personnelId }]);
    const sessionsAfterRolledBackUpdate = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM portal_auth_sessions
       WHERE user_id = $1::uuid`,
      [userId],
    );
    assert.equal(sessionsAfterRolledBackUpdate.rows[0].count, "1");
    await client.query(`
      DROP TRIGGER fail_portal_account_update_audit ON portal_account_audit_events;
      DROP FUNCTION fail_portal_account_update_audit();
    `);

    const unauthenticatedDraftList = await listServicePassageDraftsRoute(
      localApiRequest("/api/service-passages/drafts"),
    );
    assert.equal(unauthenticatedDraftList.status, 401);
    const unauthenticatedPassageHistory =
      await listServicePassageHistoryRoute(
        localApiRequest("/api/service-passages/history"),
      );
    assert.equal(unauthenticatedPassageHistory.status, 401);
    const unauthenticatedDraftCreate = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        body: {
          idempotencyKey: randomUUID(),
          data: makeServicePassageDraftData(personnelId),
        },
      }),
    );
    assert.equal(unauthenticatedDraftCreate.status, 401);

    const passageDraftData = makeServicePassageDraftData(personnelId);
    const forgedSnapshots: Array<
      Partial<
        Pick<
          typeof passageDraftData.generalData,
          "auxiliaryName" | "auxiliaryFullName" | "auxiliaryRank" | "auxiliaryCategory"
        >
      >
    > = [
      { auxiliaryName: "FICTÍCIO ADULTERADO" },
      { auxiliaryFullName: "Nome fictício adulterado" },
      { auxiliaryRank: "Major" },
      { auxiliaryCategory: "officer" },
    ];
    for (const forgedSnapshot of forgedSnapshots) {
      const forgedSnapshotResponse = await createServicePassageDraftRoute(
        localApiRequest("/api/service-passages/drafts", {
          method: "POST",
          headers: userHeaders,
          body: {
            idempotencyKey: randomUUID(),
            data: {
              ...passageDraftData,
              generalData: {
                ...passageDraftData.generalData,
                ...forgedSnapshot,
              },
            },
          },
        }),
      );
      assert.equal(forgedSnapshotResponse.status, 400);
      const forgedSnapshotBody = (await forgedSnapshotResponse.json()) as {
        error: string;
      };
      assert.match(forgedSnapshotBody.error, /snapshot.*cadastro central/i);
    }
    const missingPersonnelSnapshot = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        headers: userHeaders,
        body: {
          idempotencyKey: randomUUID(),
          data: {
            ...passageDraftData,
            generalData: {
              ...passageDraftData.generalData,
              auxiliaryId: randomUUID(),
            },
          },
        },
      }),
    );
    assert.equal(missingPersonnelSnapshot.status, 400);
    const partialSnapshotDraftCount = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM service_passage_drafts
       WHERE created_by = $1::uuid`,
      [userId],
    );
    assert.equal(partialSnapshotDraftCount.rows[0].count, "0");

    const userCreationKey = randomUUID();
    const userDraftCreationRequests = await Promise.all([
      createServicePassageDraftRoute(
        localApiRequest("/api/service-passages/drafts", {
          method: "POST",
          headers: userHeaders,
          body: {
            idempotencyKey: userCreationKey,
            data: passageDraftData,
          },
        }),
      ),
      createServicePassageDraftRoute(
        localApiRequest("/api/service-passages/drafts", {
          method: "POST",
          headers: userHeaders,
          body: {
            idempotencyKey: userCreationKey,
            data: passageDraftData,
          },
        }),
      ),
    ]);
    assert.deepEqual(
      userDraftCreationRequests.map(({ status }) => status).sort(),
      [200, 201],
    );
    const userDraftCreationResults = await Promise.all(
      userDraftCreationRequests.map(async (response) => ({
        status: response.status,
        result: (await response.json()) as {
          data: {
            id: string;
            draftVersion: number;
            data: ServicePassageDraftData;
          };
          created: boolean;
          replayed: boolean;
        },
      })),
    );
    const userDraftResult = userDraftCreationResults.find(
      ({ result }) => result.created,
    );
    const concurrentReplay = userDraftCreationResults.find(
      ({ result }) => result.replayed,
    );
    assert.ok(userDraftResult);
    assert.ok(concurrentReplay);
    const userDraftId = userDraftResult.result.data.id;
    assert.equal(concurrentReplay.result.data.id, userDraftId);
    assert.equal(userDraftResult.result.data.draftVersion, 1);
    assert.deepEqual(userDraftResult.result.data.data, passageDraftData);

    const idempotentDraftCreate = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        headers: userHeaders,
        body: {
          idempotencyKey: userCreationKey,
          data: passageDraftData,
        },
      }),
    );
    assert.equal(idempotentDraftCreate.status, 200);
    const idempotentDraftResult = (await idempotentDraftCreate.json()) as {
      data: { id: string };
      created: boolean;
      replayed: boolean;
    };
    assert.equal(idempotentDraftResult.data.id, userDraftId);
    assert.equal(idempotentDraftResult.created, false);
    assert.equal(idempotentDraftResult.replayed, true);

    const conflictingDraftCreate = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        headers: userHeaders,
        body: {
          idempotencyKey: userCreationKey,
          data: {
            ...passageDraftData,
            generalData: {
              ...passageDraftData.generalData,
              officerName: "Oficial externo fictício revisado",
            },
          },
        },
      }),
    );
    assert.equal(conflictingDraftCreate.status, 409);

    const adminDraftCreate = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        headers: adminHeaders,
        body: {
          idempotencyKey: randomUUID(),
          data: passageDraftData,
        },
      }),
    );
    assert.equal(adminDraftCreate.status, 201);
    const adminDraftResult = (await adminDraftCreate.json()) as {
      data: { id: string };
    };

    const userDraftListResponse = await listServicePassageDraftsRoute(
      localApiRequest("/api/service-passages/drafts", {
        headers: userHeaders,
      }),
    );
    assert.equal(userDraftListResponse.status, 200);
    const userDraftList = (await userDraftListResponse.json()) as {
      data: Array<{ id: string; canEdit: boolean }>;
    };
    assert.deepEqual(
      userDraftList.data
        .map(({ id, canEdit }) => ({ id, canEdit }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      [
        { id: adminDraftResult.data.id, canEdit: false },
        { id: userDraftId, canEdit: true },
      ].sort((left, right) => left.id.localeCompare(right.id)),
    );

    const userCanReadAdminDraft = await getServicePassageDraftRoute(
      localApiRequest(
        `/api/service-passages/drafts/${adminDraftResult.data.id}`,
        { headers: userHeaders },
      ),
      { params: Promise.resolve({ id: adminDraftResult.data.id }) },
    );
    assert.equal(userCanReadAdminDraft.status, 200);
    const userCanReadAdminDraftBody = (await userCanReadAdminDraft.json()) as {
      data: { canEdit: boolean };
    };
    assert.equal(userCanReadAdminDraftBody.data.canEdit, false);

    const userCannotUpdateAdminDraft = await updateServicePassageDraftRoute(
      localApiRequest(
        `/api/service-passages/drafts/${adminDraftResult.data.id}`,
        {
          method: "PUT",
          headers: userHeaders,
          body: { expectedVersion: 1, data: passageDraftData },
        },
      ),
      { params: Promise.resolve({ id: adminDraftResult.data.id }) },
    );
    assert.equal(userCannotUpdateAdminDraft.status, 403);

    const adminCanReadUserDraft = await getServicePassageDraftRoute(
      localApiRequest(`/api/service-passages/drafts/${userDraftId}`, {
        headers: adminHeaders,
      }),
      { params: Promise.resolve({ id: userDraftId }) },
    );
    assert.equal(adminCanReadUserDraft.status, 200);
    const adminCanReadUserDraftBody = (await adminCanReadUserDraft.json()) as {
      data: { canEdit: boolean };
    };
    assert.equal(adminCanReadUserDraftBody.data.canEdit, true);

    await client.query(
      `UPDATE personnel
       SET full_name = 'Militar fictício atualizado',
           war_name = 'FICTÍCIO ETAPA14 ATUALIZADO',
           rank = '3º Sargento'
       WHERE id = $1::uuid`,
      [personnelId],
    );
    const refreshedSnapshotResponse = await updateServicePassageDraftRoute(
      localApiRequest(`/api/service-passages/drafts/${userDraftId}`, {
        method: "PUT",
        headers: userHeaders,
        body: {
          expectedVersion: 1,
          data: toServicePassageDraftRequestData(passageDraftData),
        },
      }),
      { params: Promise.resolve({ id: userDraftId }) },
    );
    assert.equal(refreshedSnapshotResponse.status, 200);
    const refreshedSnapshotBody = (await refreshedSnapshotResponse.json()) as {
      data: { draftVersion: number; data: ServicePassageDraftData };
    };
    assert.equal(refreshedSnapshotBody.data.draftVersion, 2);
    assert.equal(
      refreshedSnapshotBody.data.data.generalData.auxiliaryName,
      "FICTÍCIO ETAPA14 ATUALIZADO",
    );
    assert.equal(
      refreshedSnapshotBody.data.data.generalData.auxiliaryFullName,
      "Militar fictício atualizado",
    );
    assert.equal(
      refreshedSnapshotBody.data.data.generalData.auxiliaryRank,
      "3º Sargento",
    );
    assert.equal(
      refreshedSnapshotBody.data.data.fuelings.entries[0].responsible,
      "FICTÍCIO ETAPA14 ATUALIZADO",
    );
    await client.query(
      `UPDATE personnel
       SET full_name = 'Militar fictício de autenticação',
           war_name = 'FICTÍCIO ETAPA14',
           rank = 'Cabo'
       WHERE id = $1::uuid`,
      [personnelId],
    );

    const editedPassageDraftData: ServicePassageDraftData = {
      ...passageDraftData,
      vehicleData: {
        ...passageDraftData.vehicleData,
        "APS-112": {
          ...passageDraftData.vehicleData["APS-112"],
          notes: "Observação fictícia atualizada.",
        },
      },
    };
    const concurrentAlternativeData: ServicePassageDraftData = {
      ...passageDraftData,
      vehicleData: {
        ...passageDraftData.vehicleData,
        "APS-112": {
          ...passageDraftData.vehicleData["APS-112"],
          notes: "Observação concorrente fictícia.",
        },
      },
    };
    const submitConcurrentUpdate = (data: ServicePassageDraftData) =>
      updateServicePassageDraftRoute(
        localApiRequest(`/api/service-passages/drafts/${userDraftId}`, {
          method: "PUT",
          headers: userHeaders,
          body: {
            expectedVersion: 2,
            data: toServicePassageDraftRequestData(data),
          },
        }),
        { params: Promise.resolve({ id: userDraftId }) },
      );
    const concurrentUpdates = await Promise.all([
      submitConcurrentUpdate(editedPassageDraftData),
      submitConcurrentUpdate(concurrentAlternativeData),
    ]);
    assert.deepEqual(
      concurrentUpdates.map(({ status }) => status).sort(),
      [200, 409],
    );
    const successfulUpdate = concurrentUpdates.find(
      ({ status }) => status === 200,
    );
    assert.ok(successfulUpdate);
    const userDraftUpdatedResult = (await successfulUpdate.json()) as {
      data: { draftVersion: number; data: ServicePassageDraftData };
    };
    assert.equal(userDraftUpdatedResult.data.draftVersion, 3);
    assert.ok(
      [
        editedPassageDraftData.vehicleData["APS-112"].notes,
        concurrentAlternativeData.vehicleData["APS-112"].notes,
      ].includes(
        userDraftUpdatedResult.data.data.vehicleData["APS-112"].notes,
      ),
    );
    const persistedDraftData = userDraftUpdatedResult.data.data;

    const staleDraftUpdate = await updateServicePassageDraftRoute(
      localApiRequest(`/api/service-passages/drafts/${userDraftId}`, {
        method: "PUT",
        headers: userHeaders,
        body: { expectedVersion: 1, data: passageDraftData },
      }),
      { params: Promise.resolve({ id: userDraftId }) },
    );
    assert.equal(staleDraftUpdate.status, 409);

    const persistedOwner = await client.query<{
      createdBy: string;
      updatedBy: string;
    }>(
      `SELECT created_by::text AS "createdBy", updated_by::text AS "updatedBy"
       FROM service_passage_drafts
       WHERE id = $1::uuid`,
      [userDraftId],
    );
    assert.equal(persistedOwner.rows[0].createdBy, userId);
    assert.equal(persistedOwner.rows[0].updatedBy, userId);
    const persistedPersonnelReferences = await client.query<{
      role: string;
      personnelId: string;
    }>(
      `SELECT role, personnel_id::text AS "personnelId"
       FROM service_passage_draft_personnel_refs
       WHERE draft_id = $1::uuid
       ORDER BY reference_key`,
      [userDraftId],
    );
    assert.equal(persistedPersonnelReferences.rowCount, 3);
    assert.ok(
      persistedPersonnelReferences.rows.every(
        ({ personnelId: referencedId }) => referencedId === personnelId,
      ),
    );

    const adminUpdateOfUserDraft = await updateServicePassageDraftRoute(
      localApiRequest(`/api/service-passages/drafts/${userDraftId}`, {
        method: "PUT",
        headers: adminHeaders,
        body: { expectedVersion: 3, data: persistedDraftData },
      }),
      { params: Promise.resolve({ id: userDraftId }) },
    );
    assert.equal(adminUpdateOfUserDraft.status, 200);
    const adminUpdatedDraftBody = (await adminUpdateOfUserDraft.json()) as {
      data: { draftVersion: number; data: ServicePassageDraftData };
    };
    assert.equal(adminUpdatedDraftBody.data.draftVersion, 4);
    assert.deepEqual(adminUpdatedDraftBody.data.data, persistedDraftData);
    const updatedByAdministrator = await client.query<{
      createdBy: string;
      updatedBy: string;
    }>(
      `SELECT created_by::text AS "createdBy", updated_by::text AS "updatedBy"
       FROM service_passage_drafts
       WHERE id = $1::uuid`,
      [userDraftId],
    );
    assert.equal(updatedByAdministrator.rows[0].createdBy, userId);
    assert.equal(updatedByAdministrator.rows[0].updatedBy, adminId);

    await closePersonnelPool();
    const recoveredDraft = await getServicePassageDraftRoute(
      localApiRequest(`/api/service-passages/drafts/${userDraftId}`, {
        headers: userHeaders,
      }),
      { params: Promise.resolve({ id: userDraftId }) },
    );
    assert.equal(recoveredDraft.status, 200);
    const recoveredDraftResult = (await recoveredDraft.json()) as {
      data: { draftVersion: number; data: ServicePassageDraftData };
    };
    assert.equal(recoveredDraftResult.data.draftVersion, 4);
    assert.deepEqual(recoveredDraftResult.data.data, persistedDraftData);

    const partialFinalization = await finalizeServicePassageDraftRoute(
      localApiRequest(
        `/api/service-passages/drafts/${userDraftId}/finalize`,
        {
          method: "POST",
          headers: userHeaders,
          body: { expectedVersion: 4 },
        },
      ),
      { params: Promise.resolve({ id: userDraftId }) },
    );
    assert.equal(partialFinalization.status, 400);
    const partialFinalizationError = (await partialFinalization.json()) as {
      error: string;
    };
    assert.match(partialFinalizationError.error, /ocorrência.*preenchimento/i);
    const partialPassageCount = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM service_passages
       WHERE source_draft_id = $1::uuid`,
      [userDraftId],
    );
    assert.equal(partialPassageCount.rows[0].count, "0");

    const finalizablePassageDraftData: ServicePassageDraftData = {
      ...passageDraftData,
      alterations: {
        ...passageDraftData.alterations,
        current: {
          category: "",
          date: "",
          time: "",
          description: "",
        },
      },
    };
    assert.ok(finalizablePassageDraftData.generalData);
    const invalidFinalizationData: ServicePassageDraftData = {
      ...finalizablePassageDraftData,
      generalData: {
        ...finalizablePassageDraftData.generalData,
        auxiliaryName: "",
        auxiliaryId: null,
        auxiliaryFullName: null,
        auxiliaryRank: null,
        auxiliaryCategory: null,
        driverName: "",
        driverId: null,
        driverFullName: null,
        driverRank: null,
        driverCategory: null,
      },
      fuelings: {
        ...finalizablePassageDraftData.fuelings,
        entries: finalizablePassageDraftData.fuelings.entries.map(
          (fueling) => ({
            ...fueling,
            amount: fueling.amount + 0.001,
          }),
        ),
      },
    };
    const invalidDraftResponse = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        headers: userHeaders,
        body: {
          idempotencyKey: randomUUID(),
          data: invalidFinalizationData,
        },
      }),
    );
    assert.equal(invalidDraftResponse.status, 201);
    const invalidDraftBody = (await invalidDraftResponse.json()) as {
      data: { id: string };
    };
    const invalidFinalizationResponse =
      await finalizeServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${invalidDraftBody.data.id}/finalize`,
          {
            method: "POST",
            headers: userHeaders,
            body: { expectedVersion: 1 },
          },
        ),
        { params: Promise.resolve({ id: invalidDraftBody.data.id }) },
      );
    assert.equal(invalidFinalizationResponse.status, 400);
    const invalidFinalizationBody =
      (await invalidFinalizationResponse.json()) as { error: string };
    assert.match(
      invalidFinalizationBody.error,
      /Informe os nomes do Auxiliar e do Condutor/,
    );
    assert.match(
      invalidFinalizationBody.error,
      /valor do abastecimento.*2 casas decimais/,
    );
    const invalidFinalizedPassageCount = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM service_passages
       WHERE source_draft_id = $1::uuid`,
      [invalidDraftBody.data.id],
    );
    assert.equal(invalidFinalizedPassageCount.rows[0].count, "0");

    const finalizableDraftResponse = await createServicePassageDraftRoute(
      localApiRequest("/api/service-passages/drafts", {
        method: "POST",
        headers: userHeaders,
        body: {
          idempotencyKey: randomUUID(),
          data: finalizablePassageDraftData,
        },
      }),
    );
    assert.equal(finalizableDraftResponse.status, 201);
    const finalizableDraftBody = (await finalizableDraftResponse.json()) as {
      data: { id: string; draftVersion: number };
    };
    const finalizableDraftId = finalizableDraftBody.data.id;
    assert.equal(finalizableDraftBody.data.draftVersion, 1);

    const unauthenticatedFinalization =
      await finalizeServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${finalizableDraftId}/finalize`,
          {
            method: "POST",
            body: { expectedVersion: 1 },
          },
        ),
        { params: Promise.resolve({ id: finalizableDraftId }) },
      );
    assert.equal(unauthenticatedFinalization.status, 401);

    const userCannotFinalizeAdminDraft =
      await finalizeServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${adminDraftResult.data.id}/finalize`,
          {
            method: "POST",
            headers: userHeaders,
            body: { expectedVersion: 1 },
          },
        ),
        { params: Promise.resolve({ id: adminDraftResult.data.id }) },
      );
    assert.equal(userCannotFinalizeAdminDraft.status, 403);

    const finalizationRequests = await Promise.all([
      finalizeServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${finalizableDraftId}/finalize`,
          {
            method: "POST",
            headers: userHeaders,
            body: { expectedVersion: 1 },
          },
        ),
        { params: Promise.resolve({ id: finalizableDraftId }) },
      ),
      finalizeServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${finalizableDraftId}/finalize`,
          {
            method: "POST",
            headers: userHeaders,
            body: { expectedVersion: 1 },
          },
        ),
        { params: Promise.resolve({ id: finalizableDraftId }) },
      ),
    ]);
    assert.deepEqual(
      finalizationRequests.map(({ status }) => status),
      [200, 200],
    );
    const finalizationResults = await Promise.all(
      finalizationRequests.map(async (response) =>
        (await response.json()) as {
          data: {
            id: string;
            status: string;
            draftVersion: number;
            servicePassageId: string | null;
            finalizedAt: string | null;
          };
          replayed: boolean;
        },
      ),
    );
    assert.ok(
      finalizationResults.every(
        ({ data }) =>
          data.status === "finalized" &&
          data.draftVersion === 2 &&
          data.servicePassageId &&
          data.finalizedAt,
      ),
    );
    assert.equal(
      new Set(finalizationResults.map(({ data }) => data.servicePassageId)).size,
      1,
    );
    assert.deepEqual(
      finalizationResults.map(({ replayed }) => replayed).sort(),
      [false, true],
    );
    const finalizedPassageId =
      finalizationResults[0].data.servicePassageId;
    assert.ok(finalizedPassageId);

    const finalizedHeader = await client.query<{
      createdBy: string;
      finalizedBy: string;
      status: string;
      officerName: string;
    }>(
      `SELECT
         created_by::text AS "createdBy",
         finalized_by::text AS "finalizedBy",
         status,
         officer_name_snapshot AS "officerName"
       FROM service_passages
       WHERE id = $1::uuid AND source_draft_id = $2::uuid`,
      [finalizedPassageId, finalizableDraftId],
    );
    assert.equal(finalizedHeader.rowCount, 1);
    assert.equal(finalizedHeader.rows[0].createdBy, userId);
    assert.equal(finalizedHeader.rows[0].finalizedBy, userId);
    assert.equal(finalizedHeader.rows[0].status, "finalized");
    assert.equal(
      finalizedHeader.rows[0].officerName,
      "Oficial externo fictício",
    );

    for (const [table, expected] of [
      ["service_vehicles", "2"],
      ["fuelings", "1"],
      ["occurrences", "1"],
      ["service_actions", "1"],
      ["service_passage_personnel_refs", "3"],
    ] as const) {
      const tableCountResult: { rows: Array<{ table_count: string }> } =
        await client.query<{ table_count: string }>(
          `SELECT count(*)::text AS table_count
           FROM ${table}
           WHERE service_passage_id = $1::uuid`,
          [finalizedPassageId],
        );
      assert.equal(tableCountResult.rows[0].table_count, expected, table);
    }

    const finalizedPersonnelReferences = await client.query<{
      role: string;
      personnelId: string;
      nameSnapshot: string;
      fullNameSnapshot: string;
      rankSnapshot: string;
      categorySnapshot: string;
    }>(
      `SELECT
         role,
         personnel_id::text AS "personnelId",
         name_snapshot AS "nameSnapshot",
         full_name_snapshot AS "fullNameSnapshot",
         rank_snapshot AS "rankSnapshot",
         category_snapshot AS "categorySnapshot"
       FROM service_passage_personnel_refs
       WHERE service_passage_id = $1::uuid
       ORDER BY reference_key`,
      [finalizedPassageId],
    );
    assert.deepEqual(
      finalizedPersonnelReferences.rows.map(({ role }) => role),
      ["auxiliary", "driver", "fueling_responsible"],
    );
    assert.ok(
      finalizedPersonnelReferences.rows.every(
        ({ personnelId: referenceId, nameSnapshot, fullNameSnapshot, rankSnapshot, categorySnapshot }) =>
          referenceId === personnelId &&
          nameSnapshot === "FICTÍCIO ETAPA14" &&
          fullNameSnapshot === "Militar fictício de autenticação" &&
          rankSnapshot === "Cabo" &&
          categorySnapshot === "enlisted",
      ),
    );
    const finalizedFuelingReceipt = await client.query<{
      storagePath: string | null;
      originalName: string | null;
    }>(
      `SELECT
         receipt_storage_path AS "storagePath",
         receipt_original_name AS "originalName"
       FROM fuelings
       WHERE service_passage_id = $1::uuid`,
      [finalizedPassageId],
    );
    assert.equal(finalizedFuelingReceipt.rows[0].storagePath, null);
    assert.equal(finalizedFuelingReceipt.rows[0].originalName, null);

    const finalizedDraftRead = await getServicePassageDraftRoute(
      localApiRequest(
        `/api/service-passages/drafts/${finalizableDraftId}`,
        { headers: userHeaders },
      ),
      { params: Promise.resolve({ id: finalizableDraftId }) },
    );
    assert.equal(finalizedDraftRead.status, 200);
    const finalizedDraftResult = (await finalizedDraftRead.json()) as {
      data: { status: string; draftVersion: number; servicePassageId: string };
    };
    assert.equal(finalizedDraftResult.data.status, "finalized");
    assert.equal(finalizedDraftResult.data.draftVersion, 2);
    assert.equal(finalizedDraftResult.data.servicePassageId, finalizedPassageId);

    const finalizedDraftUpdate = await updateServicePassageDraftRoute(
      localApiRequest(
        `/api/service-passages/drafts/${finalizableDraftId}`,
        {
          method: "PUT",
          headers: userHeaders,
          body: {
            expectedVersion: 2,
            data: finalizablePassageDraftData,
          },
        },
      ),
      { params: Promise.resolve({ id: finalizableDraftId }) },
    );
    assert.equal(finalizedDraftUpdate.status, 409);
    const administratorCannotEditFinalizedDraft =
      await updateServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${finalizableDraftId}`,
          {
            method: "PUT",
            headers: adminHeaders,
            body: {
              expectedVersion: 2,
              data: finalizablePassageDraftData,
            },
          },
        ),
        { params: Promise.resolve({ id: finalizableDraftId }) },
      );
    assert.equal(administratorCannotEditFinalizedDraft.status, 409);

    const finalizedDraftList = await listServicePassageDraftsRoute(
      localApiRequest("/api/service-passages/drafts", {
        headers: userHeaders,
      }),
    );
    const finalizedDraftListBody = (await finalizedDraftList.json()) as {
      data: Array<{ id: string }>;
    };
    assert.ok(
      !finalizedDraftListBody.data.some(
        ({ id }) => id === finalizableDraftId,
      ),
    );

    const userPassageHistoryResponse =
      await listServicePassageHistoryRoute(
        localApiRequest("/api/service-passages/history", {
          headers: userHeaders,
        }),
      );
    assert.equal(userPassageHistoryResponse.status, 200);
    const userPassageHistory = (await userPassageHistoryResponse.json()) as {
      data: {
        drafts: Array<{ id: string }>;
        finalized: Array<{ id: string; servicePassageId: string }>;
      };
    };
    assert.deepEqual(
      userPassageHistory.data.finalized.map(({ id }) => id),
      [finalizableDraftId],
    );
    assert.ok(
      !userPassageHistory.data.drafts.some(
        ({ id }) => id === finalizableDraftId,
      ),
    );

    const adminPassageHistoryResponse =
      await listServicePassageHistoryRoute(
        localApiRequest("/api/service-passages/history", {
          headers: adminHeaders,
        }),
      );
    assert.equal(adminPassageHistoryResponse.status, 200);
    const adminPassageHistory = (await adminPassageHistoryResponse.json()) as {
      data: { finalized: Array<{ id: string }> };
    };
    assert.ok(
      adminPassageHistory.data.finalized.some(
        ({ id }) => id === finalizableDraftId,
      ),
    );

    const adminFinalizationDraftResponse =
      await createServicePassageDraftRoute(
        localApiRequest("/api/service-passages/drafts", {
          method: "POST",
          headers: userHeaders,
          body: {
            idempotencyKey: randomUUID(),
            data: finalizablePassageDraftData,
          },
        }),
      );
    assert.equal(adminFinalizationDraftResponse.status, 201);
    const adminFinalizationDraftBody =
      (await adminFinalizationDraftResponse.json()) as {
        data: { id: string };
      };
    const adminFinalizedUserDraftId = adminFinalizationDraftBody.data.id;
    const administratorFinalization =
      await finalizeServicePassageDraftRoute(
        localApiRequest(
          `/api/service-passages/drafts/${adminFinalizedUserDraftId}/finalize`,
          {
            method: "POST",
            headers: adminHeaders,
            body: { expectedVersion: 1 },
          },
        ),
        { params: Promise.resolve({ id: adminFinalizedUserDraftId }) },
      );
    assert.equal(administratorFinalization.status, 200);
    const administratorFinalizationBody =
      (await administratorFinalization.json()) as {
        data: {
          status: string;
          canEdit: boolean;
          servicePassageId: string;
        };
      };
    assert.equal(administratorFinalizationBody.data.status, "finalized");
    assert.equal(administratorFinalizationBody.data.canEdit, false);
    const administratorFinalizedOwner = await client.query<{
      createdBy: string;
      finalizedBy: string;
    }>(
      `SELECT
         created_by::text AS "createdBy",
         finalized_by::text AS "finalizedBy"
       FROM service_passages
       WHERE id = $1::uuid`,
      [administratorFinalizationBody.data.servicePassageId],
    );
    assert.deepEqual(administratorFinalizedOwner.rows[0], {
      createdBy: userId,
      finalizedBy: adminId,
    });
    const userHistoryAfterAdministratorFinalization =
      await listServicePassageHistoryRoute(
        localApiRequest("/api/service-passages/history", {
          headers: userHeaders,
        }),
      );
    assert.equal(userHistoryAfterAdministratorFinalization.status, 200);
    const userHistoryAfterAdministratorFinalizationBody =
      (await userHistoryAfterAdministratorFinalization.json()) as {
        data: { finalized: Array<{ id: string }> };
      };
    assert.ok(
      userHistoryAfterAdministratorFinalizationBody.data.finalized.some(
        ({ id }) => id === adminFinalizedUserDraftId,
      ),
    );

    const otherOwnerFinalizedPassages = await listFinalizedServicePassages(
      adminId,
      false,
    );
    assert.deepEqual(otherOwnerFinalizedPassages, []);

    const publicPassageCountAfter = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.service_passages",
    );
    assert.equal(
      publicPassageCountAfter.rows[0].count,
      publicPassageCountBefore.rows[0].count,
    );

    const permittedAccounts = await listAccountsRoute(
      localApiRequest("/api/admin/accounts", { headers: userHeaders }),
    );
    assert.equal(permittedAccounts.status, 200);
    const permittedAccountsBody = (await permittedAccounts.json()) as {
      data: Array<{ id: string; role: string }>;
    };
    assert.ok(
      permittedAccountsBody.data.some(
        ({ id, role }) => id === userId && role === "user",
      ),
    );
    const userCannotCreateAccount = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: userHeaders,
        body: {},
      }),
    );
    assert.equal(userCannotCreateAccount.status, 403);
    const userCannotUpdateAccount = await updateAccountRoute(
      localApiRequest(`/api/admin/accounts/${adminId}`, {
        method: "PATCH",
        headers: userHeaders,
        body: { role: "user" },
      }),
      { params: Promise.resolve({ id: adminId }) },
    );
    assert.equal(userCannotUpdateAccount.status, 403);
    const permittedPersonnelList = await listPersonnelRoute(
      localApiRequest("/api/admin/personnel", { headers: userHeaders }),
    );
    assert.equal(permittedPersonnelList.status, 200);
    const userCannotCreatePersonnel = await createPersonnelRoute(
      localApiRequest("/api/admin/personnel", {
        method: "POST",
        headers: userHeaders,
        body: {},
      }),
    );
    assert.equal(userCannotCreatePersonnel.status, 403);
    const permittedUnavailabilities = await listUnavailabilitiesRoute(
      localApiRequest("/api/admin/unavailabilities", {
        headers: userHeaders,
      }),
    );
    assert.equal(permittedUnavailabilities.status, 200);
    const userCannotCreateUnavailability = await createUnavailabilityRoute(
      localApiRequest("/api/admin/unavailabilities", {
        method: "POST",
        headers: userHeaders,
        body: {},
      }),
    );
    assert.equal(userCannotCreateUnavailability.status, 403);
    const permittedPersonnel = await getPersonnelOptionsRoute(
      localApiRequest(
        "/api/personnel/options?date=2026-11-13",
        { headers: userHeaders },
      ),
    );
    assert.equal(permittedPersonnel.status, 200);
    const personnelResponse = (await permittedPersonnel.json()) as {
      data: Array<Record<string, unknown>>;
    };
    const selectedOption = personnelResponse.data.find(
      (option) => option.id === personnelId,
    );
    assert.ok(selectedOption);
    assert.deepEqual(
      Object.keys(selectedOption).sort(),
      [
        "active",
        "canAuxiliary",
        "canDriver",
        "category",
        "fullName",
        "id",
        "name",
        "rank",
      ].sort(),
    );

    const userGenerationRequest = await startGenerationRoute(
      localApiRequest("/api/admin/scale-generation/jobs", {
        method: "POST",
        headers: userHeaders,
        body: {},
      }),
    );
    assert.equal(userGenerationRequest.status, 400);

    const csrfDenied = await createAccountRoute(
      localApiRequest("/api/admin/accounts", {
        method: "POST",
        headers: {
          ...Object.fromEntries(adminHeaders.entries()),
          origin: "https://attacker.invalid",
          "sec-fetch-site": "cross-site",
        },
        body: {},
      }),
    );
    assert.equal(csrfDenied.status, 403);

    const roleUpdatedResponse = await updateAccountRoute(
      localApiRequest(`/api/admin/accounts/${userId}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: { role: "scale_manager" },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(roleUpdatedResponse.status, 400);
    const updatedUserSession = await runtimeAuth.api.getSession({
      headers: userHeaders,
    });
    assert.equal(updatedUserSession?.user.role, "user");

    const candidates = await insertFictitiousCandidates(client);
    const databaseGenerationTime = await client.query<{
      generatedAt: Date;
    }>("SELECT now() + interval '1 second' AS \"generatedAt\"");
    const jobForAudit = {
      ...makeFictitiousScaleJob(candidates),
      createdBy: adminId,
      updatedAt: databaseGenerationTime.rows[0].generatedAt.toISOString(),
    };
    const saved = await persistCompletedGenerationJob(jobForAudit);
    const transitionResponse = await transitionSavedGenerationRoute(
      localApiRequest(`/api/admin/scale-generation/saved/${saved.draft.id}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: {
          toStatus: "in_review",
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
          observation: "Revisão fictícia autenticada.",
        },
      }),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(transitionResponse.status, 200);
    const requestDecisionResponse = await transitionSavedGenerationRoute(
      localApiRequest(`/api/admin/scale-generation/saved/${saved.draft.id}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: {
          toStatus: "awaiting_approval",
          expectedVersion: 2,
          idempotencyKey: randomUUID(),
          observation: "Solicitação de decisão fictícia.",
        },
      }),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(requestDecisionResponse.status, 200);

    const otherUserSavedDetailResponse = await getSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}`,
        { headers: userHeaders },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(otherUserSavedDetailResponse.status, 200);
    const otherUserSavedDetail = (await otherUserSavedDetailResponse.json()) as {
      data: { canEdit: boolean };
    };
    assert.equal(otherUserSavedDetail.data.canEdit, false);

    const otherUserDeniedDecision = await decideSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}/decision`,
        {
          method: "POST",
          headers: userHeaders,
          body: {
            decision: "rejected",
            expectedVersion: 3,
            idempotencyKey: randomUUID(),
            justification: "Tentativa não autorizada de rejeição.",
          },
        },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(otherUserDeniedDecision.status, 403);

    const userOwnedSaved = await persistCompletedGenerationJob({
      ...makeFictitiousScaleJob(candidates, "2026-12-01"),
      createdBy: userId,
    });
    for (const [toStatus, expectedVersion] of [
      ["in_review", 1],
      ["awaiting_approval", 2],
    ] as const) {
      const userTransition = await transitionSavedGenerationRoute(
        localApiRequest(
          `/api/admin/scale-generation/saved/${userOwnedSaved.draft.id}`,
          {
            method: "PATCH",
            headers: userHeaders,
            body: {
              toStatus,
              expectedVersion,
              idempotencyKey: randomUUID(),
              observation: "Revisão fictícia do próprio usuário.",
            },
          },
        ),
        { params: Promise.resolve({ id: userOwnedSaved.draft.id }) },
      );
      assert.equal(userTransition.status, 200);
    }
    const userOwnDecision = await decideSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${userOwnedSaved.draft.id}/decision`,
        {
          method: "POST",
          headers: userHeaders,
          body: {
            decision: "approved",
            expectedVersion: 3,
            idempotencyKey: randomUUID(),
            justification: "Decisão fictícia sobre geração própria.",
          },
        },
      ),
      { params: Promise.resolve({ id: userOwnedSaved.draft.id }) },
    );
    assert.equal(userOwnDecision.status, 200);
    const userOwnDecisionBody = (await userOwnDecision.json()) as {
      data: { event: { actorId: string; decision: string } };
    };
    assert.equal(userOwnDecisionBody.data.event.actorId, userId);
    assert.equal(userOwnDecisionBody.data.event.decision, "approved");

    const detailBeforeDecisionResponse = await getSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}`,
        { headers: adminHeaders },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(detailBeforeDecisionResponse.status, 200);
    const detailBeforeDecision = (await detailBeforeDecisionResponse.json()) as {
      data: {
        administrativeStatus: string;
        draftVersion: number;
        mathematicalStatus: string;
        result: unknown;
        preparation: {
          experimentalApprovalReady: boolean;
          periodConflictCount: number;
          restConflictCount: number;
          personnelMayHaveChanged: boolean;
        };
      };
    };
    assert.equal(
      detailBeforeDecision.data.preparation.experimentalApprovalReady,
      true,
      JSON.stringify(detailBeforeDecision.data.preparation),
    );
    assert.equal(detailBeforeDecision.data.preparation.periodConflictCount, 0);
    assert.equal(detailBeforeDecision.data.preparation.restConflictCount, 0);
    const originalResult = JSON.stringify(detailBeforeDecision.data.result);
    const staleApproval = await decideSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}/decision`,
        {
          method: "POST",
          headers: adminHeaders,
          body: {
            decision: "approved",
            expectedVersion: 2,
            idempotencyKey: randomUUID(),
            justification: "Teste de versão desatualizada.",
          },
        },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(staleApproval.status, 409);

    const approvalBody = {
      decision: "approved" as const,
      expectedVersion: 3,
      idempotencyKey: randomUUID(),
      justification: "Resultado fictício revisado para teste local.",
    };
    const submitApproval = () =>
      decideSavedGenerationRoute(
        localApiRequest(
          `/api/admin/scale-generation/saved/${saved.draft.id}/decision`,
          {
            method: "POST",
            headers: adminHeaders,
            body: approvalBody,
          },
        ),
        { params: Promise.resolve({ id: saved.draft.id }) },
      );
    const concurrentApprovals = await Promise.all([
      submitApproval(),
      submitApproval(),
    ]);
    assert.deepEqual(
      concurrentApprovals.map((response) => response.status),
      [200, 200],
    );
    const concurrentApprovalBodies = await Promise.all(
      concurrentApprovals.map((response) => response.json()),
    ) as Array<{ data: { replayed: boolean; event: { actorId: string | null } } }>;
    assert.deepEqual(
      concurrentApprovalBodies.map((body) => body.data.replayed).sort(),
      [false, true],
    );
    assert.ok(
      concurrentApprovalBodies.every(
        (body) => body.data.event.actorId === adminId,
      ),
    );
    const persistedApproval = await client.query<{
      decision: string;
      draftVersion: number;
      resultVersion: number;
      mathematicalStatus: string;
      actorId: string;
      publicationEnabled: string;
      experimentalApprovalReady: string;
    }>(
      `SELECT
         decision,
         draft_version AS "draftVersion",
         result_version AS "resultVersion",
         mathematical_status AS "mathematicalStatus",
         actor_id AS "actorId",
         readiness_snapshot->>'publicationEnabled' AS "publicationEnabled",
         readiness_snapshot->>'experimentalApprovalReady' AS "experimentalApprovalReady"
       FROM duty_roster_draft_experimental_decisions
       WHERE draft_id = $1::uuid`,
      [saved.draft.id],
    );
    assert.deepEqual(persistedApproval.rows[0], {
      decision: "approved",
      draftVersion: 3,
      resultVersion: 1,
      mathematicalStatus: "FEASIBLE",
      actorId: adminId,
      publicationEnabled: "false",
      experimentalApprovalReady: "true",
    });
    await assert.rejects(
      client.query(
        `UPDATE duty_roster_draft_experimental_decisions
         SET decision = 'rejected'
         WHERE draft_id = $1::uuid`,
        [saved.draft.id],
      ),
      /decisões experimentais são imutáveis/,
    );
    await assert.rejects(
      client.query(
        `DELETE FROM duty_roster_draft_experimental_decisions
         WHERE draft_id = $1::uuid`,
        [saved.draft.id],
      ),
      /decisões experimentais são imutáveis/,
    );
    const replayApproval = await submitApproval();
    assert.equal(replayApproval.status, 200);
    const replayApprovalBody = (await replayApproval.json()) as {
      data: { replayed: boolean };
    };
    assert.equal(replayApprovalBody.data.replayed, true);

    const conflictingReplay = await decideSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}/decision`,
        {
          method: "POST",
          headers: adminHeaders,
          body: {
            ...approvalBody,
            justification: "Outra justificativa para a mesma chave.",
          },
        },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(conflictingReplay.status, 409);

    const detailAfterDecisionResponse = await getSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}`,
        { headers: adminHeaders },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    const detailAfterDecision = (await detailAfterDecisionResponse.json()) as {
      data: {
        administrativeStatus: string;
        draftVersion: number;
        mathematicalStatus: string;
        experimentalDecision: string | null;
        result: unknown;
      };
    };
    assert.equal(detailAfterDecisionResponse.status, 200);
    assert.equal(detailAfterDecision.data.administrativeStatus, "awaiting_approval");
    assert.equal(detailAfterDecision.data.draftVersion, 3);
    assert.equal(detailAfterDecision.data.mathematicalStatus, "FEASIBLE");
    assert.equal(detailAfterDecision.data.experimentalDecision, "approved");
    assert.equal(JSON.stringify(detailAfterDecision.data.result), originalResult);
    await closePersonnelPool();
    const recoveredDecision = await getSavedGeneration(
      saved.draft.id,
      adminId,
      true,
    );
    assert.equal(recoveredDecision.experimentalDecision, "approved");
    assert.equal(recoveredDecision.mathematicalStatus, "FEASIBLE");
    assert.equal(JSON.stringify(recoveredDecision.result), originalResult);

    const overlappingSaved = await persistCompletedGenerationJob(
      {
        ...makeFictitiousScaleJob(candidates),
        createdBy: adminId,
      },
    );
    for (const [toStatus, expectedVersion] of [
      ["in_review", 1],
      ["awaiting_approval", 2],
    ] as const) {
      const transition = await transitionSavedGenerationRoute(
        localApiRequest(
          `/api/admin/scale-generation/saved/${overlappingSaved.draft.id}`,
          {
            method: "PATCH",
            headers: adminHeaders,
            body: {
              toStatus,
              expectedVersion,
              idempotencyKey: randomUUID(),
              observation: "Teste fictício de conflito entre rascunhos.",
            },
          },
        ),
        { params: Promise.resolve({ id: overlappingSaved.draft.id }) },
      );
      assert.equal(transition.status, 200);
    }
    const overlappingDetailResponse = await getSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${overlappingSaved.draft.id}`,
        { headers: adminHeaders },
      ),
      { params: Promise.resolve({ id: overlappingSaved.draft.id }) },
    );
    const overlappingDetail = (await overlappingDetailResponse.json()) as {
      data: {
        draftVersion: number;
        preparation: {
          experimentalApprovalReady: boolean;
          periodConflictCount: number;
          restConflictCount: number;
        };
      };
    };
    assert.equal(overlappingDetail.data.preparation.experimentalApprovalReady, false);
    assert.ok(overlappingDetail.data.preparation.periodConflictCount > 0);
    assert.ok(overlappingDetail.data.preparation.restConflictCount > 0);
    const blockedApproval = await decideSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${overlappingSaved.draft.id}/decision`,
        {
          method: "POST",
          headers: adminHeaders,
          body: {
            decision: "approved",
            expectedVersion: overlappingDetail.data.draftVersion,
            idempotencyKey: randomUUID(),
            justification: "Teste de bloqueio obrigatório em conflito.",
          },
        },
      ),
      { params: Promise.resolve({ id: overlappingSaved.draft.id }) },
    );
    assert.equal(blockedApproval.status, 409);
    const rejectedWithConflict = await decideSavedGenerationRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${overlappingSaved.draft.id}/decision`,
        {
          method: "POST",
          headers: adminHeaders,
          body: {
            decision: "rejected",
            expectedVersion: overlappingDetail.data.draftVersion,
            idempotencyKey: randomUUID(),
            justification: "Rejeição fictícia apesar dos conflitos.",
          },
        },
      ),
      { params: Promise.resolve({ id: overlappingSaved.draft.id }) },
    );
    assert.equal(rejectedWithConflict.status, 200);
    const rejectedBody = (await rejectedWithConflict.json()) as {
      data: { event: { decision: string; actorId: string | null } };
    };
    assert.equal(rejectedBody.data.event.decision, "rejected");
    assert.equal(rejectedBody.data.event.actorId, adminId);

    const eventsResponse = await listSavedEventsRoute(
      localApiRequest(
        `/api/admin/scale-generation/saved/${saved.draft.id}/events`,
        { headers: adminHeaders },
      ),
      { params: Promise.resolve({ id: saved.draft.id }) },
    );
    assert.equal(eventsResponse.status, 200);
    const eventsBody = (await eventsResponse.json()) as {
      data: Array<{
        eventType: string;
        decision: string | null;
        actorKind: string;
        actorId: string | null;
        actorLabel: string | null;
      }>;
    };
    assert.equal(eventsBody.data.length, 3);
    assert.equal(eventsBody.data[0].actorKind, "authenticated");
    assert.equal(eventsBody.data[0].actorId, adminId);
    assert.equal(
      eventsBody.data[0].actorLabel,
      `${adminName} (${adminEmail})`,
    );
    assert.equal(eventsBody.data[2].eventType, "experimental_decision");
    assert.equal(eventsBody.data[2].decision, "approved");

    const deactivateResponse = await updateAccountRoute(
      localApiRequest(`/api/admin/accounts/${userId}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: { active: false },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(deactivateResponse.status, 200);
    assert.equal(
      await runtimeAuth.api.getSession({ headers: userHeaders }),
      null,
    );
    await client.query("DELETE FROM portal_auth_rate_limits");
    const inactiveLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        body: { email: accountEmail, password: accountPassword },
      }),
    );
    assert.equal(inactiveLogin.status, 403);

    const reactivateResponse = await updateAccountRoute(
      localApiRequest(`/api/admin/accounts/${userId}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: { active: true },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(reactivateResponse.status, 200);
    const accountHistory = await client.query<{
      action: string;
      actorId: string;
      actorRole: string;
      beforeData: { role: string; active: boolean; personnelId: string | null } | null;
      afterData: { role: string; active: boolean; personnelId: string | null };
    }>(
      `SELECT
         action,
         actor_id::text AS "actorId",
         actor_role AS "actorRole",
         before_data AS "beforeData",
         after_data AS "afterData"
       FROM portal_account_audit_events
       WHERE target_user_id = $1::uuid
       ORDER BY occurred_at, id`,
      [userId],
    );
    assert.equal(accountHistory.rowCount, 3);
    assert.ok(
      accountHistory.rows.every(
        ({ actorId, actorRole }) =>
          actorId === adminId && actorRole === "administrator",
      ),
    );
    assert.deepEqual(
      accountHistory.rows.map(({ action, beforeData, afterData }) => ({
        action,
        beforeData,
        afterData,
      })),
      [
        {
          action: "created",
          beforeData: null,
          afterData: { role: "user", active: true, personnelId },
        },
        {
          action: "updated",
          beforeData: { role: "user", active: true, personnelId },
          afterData: { role: "user", active: false, personnelId },
        },
        {
          action: "updated",
          beforeData: { role: "user", active: false, personnelId },
          afterData: { role: "user", active: true, personnelId },
        },
      ],
    );

    await client.query("DELETE FROM portal_auth_rate_limits");
    const activeAgainLogin = await runtimeAuth.handler(
      authRequest("/sign-in/email", {
        method: "POST",
        body: { email: accountEmail, password: accountPassword },
      }),
    );
    assert.equal(activeAgainLogin.status, 200);
    const activeAgainCookie = cookieHeader(activeAgainLogin);
    await client.query(
      `UPDATE portal_auth_sessions
       SET expires_at = now() - interval '1 minute'
       WHERE user_id = $1::uuid`,
      [userId],
    );
    assert.equal(
      await runtimeAuth.api.getSession({
        headers: sessionHeaders(activeAgainCookie),
      }),
      null,
    );

    const selfDowngrade = await updateAccountRoute(
      localApiRequest(`/api/admin/accounts/${adminId}`, {
        method: "PATCH",
        headers: adminHeaders,
        body: { role: "user" },
      }),
      { params: Promise.resolve({ id: adminId }) },
    );
    assert.equal(selfDowngrade.status, 409);

    await client.query("DELETE FROM portal_auth_rate_limits");
    const rateLimitedAttempts = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      rateLimitedAttempts.push(
        await runtimeAuth.handler(
          authRequest("/sign-in/email", {
            method: "POST",
            body: {
              email: `invalid-${randomUUID()}@local.test`,
              password: `X-${randomUUID()}-senha-local`,
            },
          }),
        ),
      );
    }
    assert.equal(rateLimitedAttempts[5].status, 429);
  } finally {
    await closePersonnelPool();
    await closePortalAuthPool();
    if (previousOptions === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = previousOptions;
    if (previousAdminFlag === undefined) delete process.env.ABM_DEV_ADMIN_ENABLED;
    else process.env.ABM_DEV_ADMIN_ENABLED = previousAdminFlag;
    if (previousNodeEnvironment === undefined) {
      Reflect.deleteProperty(process.env, "NODE_ENV");
    } else {
      Reflect.set(process.env, "NODE_ENV", previousNodeEnvironment);
    }
    if (createdSchema) await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    await client.end();
  }
});

function makeServicePassageDraftData(
  personnelId: string,
): ServicePassageDraftData {
  const personnelName = "Militar fictício de autenticação";
  const personnelWarName = "FICTÍCIO ETAPA14";
  const fueling: ServicePassageDraftData["fuelings"]["entries"][number] = {
    id: 1,
    vehicleId: "APS-112",
    date: "2026-11-13",
    time: "09:30",
    responsible: personnelWarName,
    responsibleId: personnelId,
    responsibleFullName: personnelName,
    responsibleRank: "Cabo",
    responsibleCategory: "enlisted",
    odometer: 1005,
    liters: 2.5,
    amount: 15.75,
    balance: 0,
    receiptName: "comprovante-ficticio.jpg",
  };

  return {
    schemaVersion: 1,
    currentStep: 3,
    highestUnlockedStep: 3,
    generalData: {
      startDate: "2026-11-13",
      startTime: "08:00",
      endDate: "2026-11-14",
      endTime: "08:00",
      officerName: "Oficial externo fictício",
      officerId: null,
      officerSource: "external",
      officerFullName: null,
      officerRank: null,
      officerCategory: null,
      auxiliaryName: personnelWarName,
      auxiliaryId: personnelId,
      auxiliaryFullName: personnelName,
      auxiliaryRank: "Cabo",
      auxiliaryCategory: "enlisted",
      driverName: personnelWarName,
      driverId: personnelId,
      driverFullName: personnelName,
      driverRank: "Cabo",
      driverCategory: "enlisted",
    },
    vehicleData: {
      "APS-112": {
        status: "Operacional",
        initialOdometer: "1000",
        finalOdometer: "1012",
        tankLevel: "2/4 (meio)",
        notes: "Viatura fictícia em condições de uso.",
      },
      "AR-99": {
        status: "Baixada",
        initialOdometer: "",
        finalOdometer: "",
        tankLevel: "",
        notes: "Aguardando reparo fictício.",
      },
    },
    fuelings: {
      entries: [fueling],
      current: {
        id: 0,
        vehicleId: "",
        date: "2026-11-13",
        time: "",
        responsible: "",
        responsibleId: null,
        responsibleFullName: null,
        responsibleRank: null,
        responsibleCategory: null,
        odometer: "",
        liters: "",
        amount: "",
        balance: "",
        receiptName: "",
      },
      nextId: 2,
    },
    alterations: {
      occurrences: [
        {
          id: 1,
          isNoChange: false,
          category: "Viaturas",
          date: "2026-11-13",
          time: "10:00",
          description: "Registro de ocorrência fictícia.",
        },
      ],
      current: {
        category: "Patrimônio",
        date: "",
        time: "",
        description: "Rascunho parcial de ocorrência fictícia.",
      },
      actionsBySector: {
        Frota: "Verificar o item fictício.",
        Patrimônio: "",
        Pessoal: "",
      },
      nextId: 2,
    },
  };
}

function authRequest(
  path: string,
  options: {
    method: "GET" | "POST";
    body?: unknown;
    cookie?: string;
    origin?: string;
    fetchSite?: string;
  },
) {
  const headers = new Headers({
    host: "localhost:3000",
    origin: options.origin ?? "http://localhost:3000",
    "sec-fetch-site": options.fetchSite ?? "same-origin",
    "x-abm-client-ip": "127.0.0.1",
  });
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options.cookie) headers.set("cookie", options.cookie);
  return new Request(`http://localhost:3000/api/auth${path}`, {
    method: options.method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

function localApiRequest(
  path: string,
  options: {
    method?: string;
    headers?: HeadersInit;
    body?: unknown;
  } = {},
) {
  const headers = new Headers({ host: "localhost:3000" });
  new Headers(options.headers).forEach((value, key) =>
    headers.set(key, value),
  );
  const method = options.method ?? "GET";
  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
    if (!headers.has("origin")) headers.set("origin", "http://localhost:3000");
    if (!headers.has("sec-fetch-site")) {
      headers.set("sec-fetch-site", "same-origin");
    }
  }
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

function sessionHeaders(cookie: string) {
  return new Headers({
    host: "localhost:3000",
    cookie,
  });
}

function cookieHeader(response: Response) {
  const cookies = response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .filter((cookie) => !cookie.endsWith("="));
  assert.ok(cookies.length > 0, "A resposta de login deve criar um cookie.");
  return cookies.join("; ");
}

async function insertFictitiousCandidates(client: Client) {
  const candidates: SimulationCandidate[] = Array.from(
    { length: 10 },
    (_, index) => ({
      id: randomUUID(),
      name: `FICTÍCIO AUDITORIA ${String(index + 1).padStart(2, "0")}`,
      rank: "Cabo",
      category: "enlisted",
      entryDate: "2020-01-01",
      canAuxiliary: true,
      canDriver: true,
      unavailabilities: [],
    }),
  );
  for (const person of candidates) {
    await client.query(
      `INSERT INTO personnel (id, full_name, war_name, rank, entry_date)
       VALUES ($1::uuid, $2, $3, $4, $5::date)`,
      [
        person.id,
        `Militar fictício ${person.name}`,
        person.name,
        person.rank,
        person.entryDate,
      ],
    );
  }
  return candidates;
}
