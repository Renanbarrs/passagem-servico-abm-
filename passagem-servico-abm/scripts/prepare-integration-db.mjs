import { Client } from "pg";

if (
  process.env.CI !== "true" ||
  process.env.ABM_CI_INTEGRATION_BOOTSTRAP !== "true"
) {
  throw new Error(
    "O bootstrap de integração só pode rodar em um job CI explicitamente habilitado.",
  );
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL não está configurada para o PostgreSQL temporário.");
}

let databaseUrl;
try {
  databaseUrl = new URL(connectionString);
} catch {
  throw new Error("DATABASE_URL não contém uma URL válida.");
}

if (
  !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
  !["localhost", "127.0.0.1", "::1", "[::1]"].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== "/portal_abm_dev"
) {
  throw new Error(
    "O bootstrap aceita somente o banco portal_abm_dev em loopback.",
  );
}

const client = new Client({ connectionString });
await client.connect();
try {
  const existingTables = await client.query(
    `SELECT count(*)::text AS count
     FROM pg_catalog.pg_tables
     WHERE schemaname = 'public'`,
  );
  if (existingTables.rows[0].count !== "0") {
    throw new Error(
      "O schema public do PostgreSQL de integração precisa estar vazio antes do bootstrap.",
    );
  }

  await client.query(
    "CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public",
  );
  await client.query(
    "CREATE TABLE public.personnel (id uuid PRIMARY KEY)",
  );
  await client.query(
    "CREATE TABLE public.service_passages (id uuid PRIMARY KEY)",
  );
  console.log(
    "Bootstrap mínimo preparado: btree_gist e as tabelas public.personnel/service_passages.",
  );
} finally {
  await client.end();
}
