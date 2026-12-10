import "server-only";

import { Pool } from "pg";

let pool: Pool | undefined;

export class DatabaseConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
}

export function getPersonnelPool() {
  if (process.env.NODE_ENV !== "development") {
    throw new DatabaseConfigurationError(
      "O cadastro administrativo está disponível somente em desenvolvimento.",
    );
  }
  if (process.env.ABM_DEV_ADMIN_ENABLED !== "true") {
    throw new DatabaseConfigurationError(
      "Ative ABM_DEV_ADMIN_ENABLED somente no ambiente local de desenvolvimento.",
    );
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new DatabaseConfigurationError(
      "DATABASE_URL não está configurada. Copie .env.example para .env.local.",
    );
  }

  const databaseUrl = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
    !["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname) ||
    databaseUrl.pathname !== "/portal_abm_dev"
  ) {
    throw new DatabaseConfigurationError(
      "O cadastro aceita somente o PostgreSQL local portal_abm_dev.",
    );
  }

  pool ??= new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 3_000,
  });
  return pool;
}

export async function closePersonnelPool() {
  if (pool) {
    const currentPool = pool;
    pool = undefined;
    await currentPool.end();
  }
}
