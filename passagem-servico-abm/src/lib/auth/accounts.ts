import "server-only";

import { getAuth } from "@/lib/auth";
import {
  isPortalRole,
  type PortalRole,
} from "@/lib/auth/permissions";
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

export async function listPortalAccounts(
  requestHeaders: Headers,
): Promise<PortalAccount[]> {
  const response = await getAuth().api.listUsers({
    query: {
      limit: 100,
      offset: 0,
      sortBy: "createdAt",
      sortDirection: "desc",
    },
    headers: requestHeaders,
  });
  const users = response.users;
  if (users.length === 0) return [];

  const linkResult = await getPersonnelPool().query<{
    userId: string;
    personnelId: string;
    personnelName: string;
    personnelRank: string;
  }>(
    `SELECT
       l.user_id AS "userId",
       l.personnel_id AS "personnelId",
       p.war_name AS "personnelName",
       p.rank AS "personnelRank"
     FROM portal_account_personnel_links l
     JOIN personnel p ON p.id = l.personnel_id
     WHERE l.user_id = ANY($1::uuid[])`,
    [users.map((user) => user.id)],
  );
  const links = new Map(
    linkResult.rows.map((link) => [link.userId, link]),
  );

  return users.map((user) => {
    if (!isPortalRole(user.role)) {
      throw new Error("Uma conta persistida tem um perfil de acesso inválido.");
    }
    const link = links.get(user.id);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      active: !user.banned,
      personnelId: link?.personnelId ?? null,
      personnelName: link?.personnelName ?? null,
      personnelRank: link?.personnelRank ?? null,
      createdAt: toIsoString(user.createdAt),
    };
  });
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
  requestHeaders: Headers,
) {
  if (input.personnelId) {
    await ensurePersonnelExists(input.personnelId);
  }

  const created = await getAuth().api.createUser({
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
      role: input.role,
    },
    headers: requestHeaders,
  });

  if (input.personnelId) {
    await getPersonnelPool().query(
      `INSERT INTO portal_account_personnel_links (user_id, personnel_id)
       VALUES ($1::uuid, $2::uuid)`,
      [created.user.id, input.personnelId],
    );
  }

  const accounts = await listPortalAccounts(requestHeaders);
  const account = accounts.find(({ id }) => id === created.user.id);
  if (!account) {
    throw new Error("A nova conta não apareceu na consulta de confirmação.");
  }
  return account;
}

export async function updatePortalAccount(
  id: string,
  patch: PortalAccountPatch,
  actorId: string,
  requestHeaders: Headers,
) {
  if (!isUuid(id)) throw new AccountNotFoundError();

  const pool = getPersonnelPool();
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query("SELECT pg_advisory_xact_lock($1)", [814203672]);

    const selected = await client.query<{
      id: string;
      role: PortalRole;
      banned: boolean;
    }>(
      `SELECT id, role, banned
       FROM portal_auth_users
       WHERE id = $1::uuid
      `,
      [id],
    );
    if (selected.rowCount !== 1) throw new AccountNotFoundError();

    const current = selected.rows[0];
    const nextRole = patch.role ?? current.role;
    const nextActive = patch.active ?? !current.banned;
    if (
      actorId === id &&
      ((!nextActive && !current.banned) ||
        (nextRole !== current.role && nextRole !== "portal_admin"))
    ) {
      throw new AccountConflictError(
        "Não é permitido desativar a própria conta ou remover seu acesso administrativo.",
      );
    }

    if (
      current.role === "portal_admin" &&
      !current.banned &&
      (nextRole !== "portal_admin" || !nextActive)
    ) {
      const activeAdmins = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM portal_auth_users
         WHERE role = 'portal_admin' AND banned = false`,
      );
      if (Number(activeAdmins.rows[0].count) <= 1) {
        throw new AccountConflictError(
          "Não é possível remover ou desativar a última conta administradora ativa.",
        );
      }
    }

    if (patch.personnelId !== undefined) {
      if (patch.personnelId) {
        const personnel = await client.query(
          `SELECT 1 FROM personnel
           WHERE id = $1::uuid
             AND active = true
             AND war_name LIKE 'FICTÍCIO %'`,
          [patch.personnelId],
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
          [id, patch.personnelId],
        );
      } else {
        await client.query(
          "DELETE FROM portal_account_personnel_links WHERE user_id = $1::uuid",
          [id],
        );
      }
    }

    if (patch.role && patch.role !== current.role) {
      await getAuth().api.setRole({
        body: { userId: id, role: patch.role },
        headers: requestHeaders,
      });
    }
    if (patch.active === true && current.banned) {
      await getAuth().api.unbanUser({
        body: { userId: id },
        headers: requestHeaders,
      });
    } else if (patch.active === false && !current.banned) {
      await getAuth().api.banUser({
        body: {
          userId: id,
          banReason: "Conta inativada por administrador do Portal.",
        },
        headers: requestHeaders,
      });
    }

    await client.query("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Falha ao reverter atualização de conta:", rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }

  const accounts = await listPortalAccounts(requestHeaders);
  const account = accounts.find((item) => item.id === id);
  if (!account) throw new AccountNotFoundError();
  return account;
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
