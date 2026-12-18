import { spawnSync } from "node:child_process";
import path from "node:path";
import nextEnv from "@next/env";
import pg from "pg";

const { loadEnvConfig } = nextEnv;

process.env.NODE_ENV = "development";
loadEnvConfig(process.cwd());

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || process.env.ABM_DEV_ADMIN_ENABLED !== "true") {
  throw new Error(
    "Configure o PostgreSQL local e ABM_DEV_ADMIN_ENABLED=true em .env.local.",
  );
}

const parsedDatabaseUrl = new URL(databaseUrl);
if (
  !["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol) ||
  !["localhost", "127.0.0.1", "::1"].includes(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/portal_abm_dev"
) {
  throw new Error(
    "A criação inicial de contas aceita somente o banco local portal_abm_dev.",
  );
}

const argumentsForAdmin = process.argv.slice(2);
if (
  argumentsForAdmin.some((argument) =>
    ["--password", "--force", "--yes", "-y", "--role", "--config"].includes(
      argument.split("=")[0],
    ),
  )
) {
  throw new Error(
    "Não informe senha, perfil ou opções de força na linha de comando.",
  );
}

function optionValue(name) {
  const index = argumentsForAdmin.indexOf(name);
  if (index >= 0) return argumentsForAdmin[index + 1] ?? "";
  const assignment = argumentsForAdmin.find((argument) =>
    argument.startsWith(`${name}=`),
  );
  return assignment?.slice(name.length + 1) ?? "";
}

const email = optionValue("--email").trim().toLowerCase();
const name = optionValue("--name").trim();
if (
  !email ||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  !name ||
  name.length > 120
) {
  throw new Error(
    'Informe --email e --name. Exemplo: npm.cmd run auth:create-admin -- --email administrador.local@exemplo.invalid --name "Administrador local"',
  );
}

const { Client } = pg;
const client = new Client({ connectionString: databaseUrl });
const bootstrapLock = 814203671;
let lockAcquired = false;

try {
  await client.connect();
  await client.query("SELECT pg_advisory_lock($1)", [bootstrapLock]);
  lockAcquired = true;

  const schema = await client.query(
    "SELECT to_regclass('portal_auth_users') AS \"tableName\"",
  );
  if (!schema.rows[0]?.tableName) {
    throw new Error("Aplique as migrações locais antes de criar a conta inicial.");
  }

  const accounts = await client.query(
    "SELECT count(*)::text AS count FROM portal_auth_users",
  );
  if (accounts.rows[0].count !== "0") {
    throw new Error(
      "A tabela de contas já contém registros. O bootstrap só funciona no primeiro usuário; use Administração > Contas após entrar.",
    );
  }

  const cliPath = path.resolve("node_modules/auth/dist/index.mjs");
  const result = spawnSync(
    process.execPath,
    [
      cliPath,
      "create-admin",
      "--config",
      "src/lib/auth-cli.ts",
      "--email",
      email,
      "--name",
      name,
      "--role",
      "administrator",
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: "development" },
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("A CLI Better Auth não conseguiu criar a conta inicial.");
  }

  const createdAccount = await client.query(
    "SELECT id::text AS id FROM portal_auth_users WHERE lower(email) = $1",
    [email],
  );
  if (createdAccount.rowCount !== 1) {
    throw new Error("A conta inicial não pôde ser confirmada no PostgreSQL.");
  }
  const accountId = createdAccount.rows[0].id;
  try {
    await client.query(
      `INSERT INTO portal_account_audit_events (
         target_user_id, action, actor_kind, actor_label, before_data, after_data
       ) VALUES (
         $1::uuid, 'created', 'system', 'system:bootstrap', NULL,
         $2::jsonb
       )`,
      [
        accountId,
        JSON.stringify({
          role: "administrator",
          active: true,
          personnelId: null,
        }),
      ],
    );
  } catch (error) {
    try {
      await client.query(
        "DELETE FROM portal_auth_users WHERE id = $1::uuid",
        [accountId],
      );
    } catch (cleanupError) {
      console.error(
        "Falha ao compensar a conta inicial após erro de auditoria:",
        cleanupError instanceof Error ? cleanupError.name : "erro não identificado",
      );
      throw new Error(
        "A auditoria do bootstrap falhou e a conta não pôde ser compensada.",
      );
    }
    throw new Error(
      error instanceof Error
        ? `A auditoria do bootstrap falhou; a conta foi removida: ${error.message}`
        : "A auditoria do bootstrap falhou; a conta foi removida.",
    );
  }
} finally {
  if (lockAcquired) {
    await client.query("SELECT pg_advisory_unlock($1)", [bootstrapLock]);
  }
  await client.end();
}
