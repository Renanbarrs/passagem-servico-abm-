import "server-only";

import { getAuth } from "@/lib/auth";
import {
  isPortalAdministrator,
  isPortalRole,
  type PortalActor,
  type PortalRole,
} from "@/lib/auth/permissions";
import type { PoolClient, QueryResultRow } from "pg";
import { getPersonnelPool } from "@/lib/personnel/database";
import { isUuid } from "@/lib/personnel/validation";

export type PortalAccount = {
  id: string;
  name: string;
  email: string;
  role: PortalRole;
  active: boolean;
  personnelId: string | null;
  personnelName: string | null;
  personnelRank: string | null;
  createdAt: string;
};

export type NewPortalAccount = {
  name: string;
  email: string;
  password: string;
  role: PortalRole;
  personnelId: string | null;
};

export type PortalAccountPatch = {
  role?: PortalRole;
  active?: boolean;
  personnelId?: string | null;
};

export type AccountAuditActor = PortalActor;

type PortalAccountRow = QueryResultRow & {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  personnelId: string | null;
  personnelName: string | null;
  personnelRank: string | null;
  createdAt: Date | string;
};

const portalAccountSelect = `
  SELECT
    u.id::text AS id,
    u.name,
    u.email,
    u.role,
    NOT u.banned AS active,
    l.personnel_id::text AS "personnelId",
    p.war_name AS "personnelName",
    p.rank AS "personnelRank",
    u.created_at AS "createdAt"
  FROM portal_auth_users u
  LEFT JOIN portal_account_personnel_links l ON l.user_id = u.id
  LEFT JOIN personnel p ON p.id = l.personnel_id
`;

export type AccountPersonnelOption = {
  id: string;
  name: string;
  rank: string;
};

export class AccountInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountInputError";
  }
}

export class AccountNotFoundError extends Error {
  constructor() {
    super("A conta solicitada não foi encontrada.");
    this.name = "AccountNotFoundError";
  }
}

export class AccountConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountConflictError";
  }
}

export class AccountCompensationError extends Error {
  constructor() {
    super(
      "A operação da conta falhou e a compensação do usuário Better Auth também falhou; verifique o estado local antes de tentar novamente.",
    );
    this.name = "AccountCompensationError";
  }
}

export function parseNewPortalAccount(value: unknown): NewPortalAccount {
  if (!isRecord(value) || !hasExactKeys(value, [
    "email",
    "name",
    "password",
    "personnelId",
    "role",
  ])) {
    throw new AccountInputError("Informe os campos esperados para criar a conta.");
  }

  const name = typeof value.name === "string" ? value.name.trim() : "";
  const email = typeof value.email === "string"
    ? value.email.trim().toLowerCase()
    : "";
  const password = typeof value.password === "string" ? value.password : "";
  const personnelId = parsePersonnelId(value.personnelId);

  if (!name || name.length > 120) {
    throw new AccountInputError("Informe um nome de exibição com até 120 caracteres.");
  }
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new AccountInputError("Informe um e-mail de acesso válido.");
  }
  if (password.length < 12 || password.length > 128) {
    throw new AccountInputError("A senha deve conter de 12 a 128 caracteres.");
  }
  if (!isPortalRole(value.role)) {
    throw new AccountInputError("Selecione um perfil de acesso válido.");
  }

  return { name, email, password, role: value.role, personnelId };
}

export function parsePortalAccountPatch(value: unknown): PortalAccountPatch {
  if (!isRecord(value)) {
    throw new AccountInputError("Informe os dados da conta.");
  }

  const allowedKeys = ["active", "personnelId", "role"];
  if (
    Object.keys(value).length === 0 ||
    Object.keys(value).some((key) => !allowedKeys.includes(key))
  ) {
    throw new AccountInputError("A atualização contém campos inválidos.");
  }

  const patch: PortalAccountPatch = {};
  if ("role" in value) {
    if (!isPortalRole(value.role)) {
      throw new AccountInputError("Selecione um perfil de acesso válido.");
    }
    patch.role = value.role;
  }
  if ("active" in value) {
    if (typeof value.active !== "boolean") {
      throw new AccountInputError("O estado da conta é inválido.");
    }
    patch.active = value.active;
  }
  if ("personnelId" in value) {
    patch.personnelId = parsePersonnelId(value.personnelId);
  }
  return patch;
}

export async function listPortalAccounts(): Promise<PortalAccount[]> {
  const result = await getPersonnelPool().query<PortalAccountRow>(
    `${portalAccountSelect}
     ORDER BY u.created_at DESC, u.id`,
  );
  return result.rows.map(toPortalAccount);
}

export async function listAccountPersonnelOptions(): Promise<
  AccountPersonnelOption[]
> {
  const result = await getPersonnelPool().query<AccountPersonnelOption>(
    `SELECT id, war_name AS name, rank
     FROM personnel
     WHERE active = true AND war_name LIKE 'FICTÍCIO %'
     ORDER BY lower(war_name), id
     LIMIT 100`,
  );
  return result.rows;
}

export async function createPortalAccount(
  input: NewPortalAccount,
  actor: AccountAuditActor,
  requestHeaders: Headers,
) {
  assertAccountAdministrator(actor);
  if (input.personnelId) await ensurePersonnelExists(input.personnelId);
  const created = await getAuth().api.createUser({
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      role: input.role,
    },
    headers: requestHeaders,
  });
  const pool = getPersonnelPool();
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;
    if (input.personnelId) {
      await linkAccountToPersonnel(client, created.user.id, input.personnelId);
    }
    await insertAccountAuditEvent(client, {
      actor,
      targetUserId: created.user.id,
      action: "created",
      beforeData: null,
      afterData: {
        role: input.role,
        active: true,
        personnelId: input.personnelId,
      },
    });
    const account = await selectPortalAccount(client, created.user.id);
    await client.query("COMMIT");
    transactionStarted = false;
    return account;
  } catch (error) {
    if (client && transactionStarted) {
      await rollbackAccountTransaction(client);
    }
    try {
      await removeCreatedPortalUser(pool, created.user.id);
    } catch (compensationError) {
      console.error(
        "Falha ao compensar a criação parcial de conta:",
        compensationError instanceof Error
          ? compensationError.name
          : "erro não identificado",
      );
      throw new AccountCompensationError();
    }
    throw normalizeAccountError(error);
  } finally {
    client?.release();
  }
}

export async function updatePortalAccount(
  id: string,
  patch: PortalAccountPatch,
  actor: AccountAuditActor,
) {
  if (!isUuid(id)) throw new AccountNotFoundError();
  assertAccountAdministrator(actor);

  const pool = getPersonnelPool();
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query("SELECT pg_advisory_xact_lock($1)", [814203672]);

    const selected = await client.query<{
      id: string;
      role: string;
      banned: boolean;
      banReason: string | null;
      banExpires: Date | string | null;
      personnelId: string | null;
    }>(
      `SELECT
         u.id,
         u.role,
         u.banned,
         u."banReason" AS "banReason",
         u."banExpires" AS "banExpires",
         (SELECT personnel_id::text
          FROM portal_account_personnel_links
          WHERE user_id = u.id) AS "personnelId"
       FROM portal_auth_users u
       WHERE u.id = $1::uuid
       FOR UPDATE
      `,
      [id],
    );
    if (selected.rowCount !== 1) throw new AccountNotFoundError();

    const current = selected.rows[0];
    if (!isPortalRole(current.role)) {
      throw new AccountInputError("A conta persistida tem um perfil inválido.");
    }
    const nextRole = patch.role ?? current.role;
    const nextActive = patch.active ?? !current.banned;
    if (
      actor.id === id &&
      ((!nextActive && !current.banned) ||
        (nextRole !== current.role && nextRole !== "administrator"))
    ) {
      throw new AccountConflictError(
        "Não é permitido desativar a própria conta ou remover seu acesso administrativo.",
      );
    }

    if (
      current.role === "administrator" &&
      !current.banned &&
      (nextRole !== "administrator" || !nextActive)
    ) {
      const activeAdmins = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM portal_auth_users
         WHERE role = 'administrator' AND banned = false`,
      );
      if (Number(activeAdmins.rows[0].count) <= 1) {
        throw new AccountConflictError(
          "Não é possível remover ou desativar a última conta administradora ativa.",
        );
      }
    }

    const nextPersonnelId =
      patch.personnelId === undefined
        ? current.personnelId
        : patch.personnelId;
    if (nextPersonnelId !== current.personnelId) {
      if (nextPersonnelId) {
        await linkAccountToPersonnel(client, id, nextPersonnelId);
      } else {
        await client.query(
          "DELETE FROM portal_account_personnel_links WHERE user_id = $1::uuid",
          [id],
        );
      }
    }

    const roleChanged = nextRole !== current.role;
    const activeChanged = nextActive === current.banned;
    if (roleChanged || activeChanged) {
      const banReason = nextActive
        ? null
        : current.banned
          ? current.banReason
          : "Conta inativada por administrador do Portal.";
      const banExpires = nextActive ? null : current.banExpires;
      await client.query(
        `UPDATE portal_auth_users
         SET role = $2,
             banned = $3,
             "banReason" = $4,
             "banExpires" = $5,
             updated_at = now()
         WHERE id = $1::uuid`,
        [id, nextRole, !nextActive, banReason, banExpires],
      );
    }
    if (!nextActive && !current.banned) {
      await client.query(
        "DELETE FROM portal_auth_sessions WHERE user_id = $1::uuid",
        [id],
      );
    }

    const beforeData = {
      role: current.role,
      active: !current.banned,
      personnelId: current.personnelId,
    };
    const afterData = {
      role: nextRole,
      active: nextActive,
      personnelId: nextPersonnelId,
    };
    if (JSON.stringify(beforeData) !== JSON.stringify(afterData)) {
      await insertAccountAuditEvent(client, {
        actor,
        targetUserId: id,
        action: "updated",
        beforeData,
        afterData,
      });
    }

    const account = await selectPortalAccount(client, id);
    await client.query("COMMIT");
    transactionStarted = false;
    return account;
  } catch (error) {
    if (transactionStarted) await rollbackAccountTransaction(client);
    throw normalizeAccountError(error);
  } finally {
    client.release();
  }
}

async function ensurePersonnelExists(id: string) {
  const result = await getPersonnelPool().query(
    `SELECT 1 FROM personnel
     WHERE id = $1::uuid
       AND active = true
       AND war_name LIKE 'FICTÍCIO %'`,
    [id],
  );
  if (result.rowCount !== 1) {
    throw new AccountInputError("O militar associado não foi encontrado.");
  }
}

async function linkAccountToPersonnel(
  client: PoolClient,
  userId: string,
  personnelId: string,
) {
  const personnel = await client.query(
    `SELECT 1 FROM personnel
     WHERE id = $1::uuid
       AND active = true
       AND war_name LIKE 'FICTÍCIO %'
     FOR KEY SHARE`,
    [personnelId],
  );
  if (personnel.rowCount !== 1) {
    throw new AccountInputError("O militar associado não foi encontrado.");
  }
  await client.query(
    `INSERT INTO portal_account_personnel_links
       (user_id, personnel_id, updated_at)
     VALUES ($1::uuid, $2::uuid, now())
     ON CONFLICT (user_id) DO UPDATE
     SET personnel_id = EXCLUDED.personnel_id, updated_at = now()`,
    [userId, personnelId],
  );
}

async function selectPortalAccount(
  client: PoolClient,
  id: string,
): Promise<PortalAccount> {
  const result = await client.query<PortalAccountRow>(
    `${portalAccountSelect}
     WHERE u.id = $1::uuid`,
    [id],
  );
  if (result.rowCount !== 1) throw new AccountNotFoundError();
  return toPortalAccount(result.rows[0]);
}

async function insertAccountAuditEvent(
  client: PoolClient,
  input: {
    actor: AccountAuditActor;
    targetUserId: string;
    action: "created" | "updated";
    beforeData: Record<string, unknown> | null;
    afterData: Record<string, unknown>;
  },
) {
  const actorLink = await client.query<{ personnelId: string }>(
    `SELECT personnel_id::text AS "personnelId"
     FROM portal_account_personnel_links
     WHERE user_id = $1::uuid`,
    [input.actor.id],
  );
  await client.query(
    `INSERT INTO portal_account_audit_events (
       target_user_id,
       action,
       actor_kind,
       actor_id,
       actor_personnel_id,
       actor_role,
       actor_label,
       before_data,
       after_data
     ) VALUES (
       $1::uuid, $2, 'authenticated', $3::uuid, $4::uuid, $5, $6, $7::jsonb, $8::jsonb
     )`,
    [
      input.targetUserId,
      input.action,
      input.actor.id,
      actorLink.rows[0]?.personnelId ?? null,
      input.actor.role,
      `${input.actor.name} (${input.actor.email})`,
      input.beforeData ? JSON.stringify(input.beforeData) : null,
      JSON.stringify(input.afterData),
    ],
  );
}

async function removeCreatedPortalUser(pool: ReturnType<typeof getPersonnelPool>, id: string) {
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query("DELETE FROM portal_account_personnel_links WHERE user_id = $1::uuid", [id]);
    await client.query("DELETE FROM portal_auth_users WHERE id = $1::uuid", [id]);
    await client.query("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) await rollbackAccountTransaction(client);
    throw error;
  } finally {
    client.release();
  }
}

async function rollbackAccountTransaction(client: PoolClient) {
  try {
    await client.query("ROLLBACK");
  } catch (error) {
    console.error(
      "Falha ao reverter a transação de conta do Portal:",
      error instanceof Error ? error.name : "erro não identificado",
    );
  }
}

function assertAccountAdministrator(actor: AccountAuditActor) {
  if (
    !isUuid(actor.id) ||
    !isPortalAdministrator(actor.role) ||
    !actor.name.trim() ||
    !actor.email.trim()
  ) {
    throw new AccountInputError("A operação exige uma sessão administradora válida.");
  }
}

function toPortalAccount(row: PortalAccountRow): PortalAccount {
  if (!isPortalRole(row.role)) {
    throw new Error("Uma conta persistida tem um perfil de acesso inválido.");
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active,
    personnelId: row.personnelId,
    personnelName: row.personnelName,
    personnelRank: row.personnelRank,
    createdAt: toIsoString(row.createdAt),
  };
}

function normalizeAccountError(error: unknown) {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === "portal_account_personnel_links_personnel_unique"
  ) {
    return new AccountConflictError(
      "Este militar já está vinculado a outra conta.",
    );
  }
  return error;
}

function parsePersonnelId(value: unknown): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !isUuid(value)) {
    throw new AccountInputError("O UUID do militar associado é inválido.");
  }
  return value;
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]) {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toIsoString(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
