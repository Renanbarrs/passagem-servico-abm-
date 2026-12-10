import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const migrationsDirectory = fileURLToPath(
  new URL("../database/migrations/", import.meta.url),
);
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("Defina DATABASE_URL em .env.local antes de migrar.");
}

const parsedDatabaseUrl = new URL(databaseUrl);
if (
  !["localhost", "127.0.0.1", "::1"].includes(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/portal_abm_dev"
) {
  throw new Error(
    "As migrações desta etapa só podem usar o banco local portal_abm_dev.",
  );
}

const client = new Client({ connectionString: databaseUrl });

try {
  await client.connect();
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const baseline = await client.query(
    "SELECT to_regclass('public.service_passages') AS table_name",
  );
  const hasAppliedMigrations = await client.query(
    "SELECT EXISTS (SELECT 1 FROM schema_migrations) AS has_migrations",
  );
  if (
    baseline.rows[0].table_name !== null &&
    !hasAppliedMigrations.rows[0].has_migrations
  ) {
    throw new Error(
      "O banco já contém service_passages sem histórico de migrações. Interrompi para não reaplicar a migração inicial.",
    );
  }

  const files = (await readdir(migrationsDirectory))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  const applied = await client.query("SELECT name FROM schema_migrations");
  const appliedNames = new Set(applied.rows.map((row) => row.name));

  for (const name of files) {
    if (appliedNames.has(name)) {
      console.log(`Já aplicada: ${name}`);
      continue;
    }

    const sql = await readFile(path.join(migrationsDirectory, name), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [
        name,
      ]);
      await client.query("COMMIT");
      console.log(`Aplicada: ${name}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}
