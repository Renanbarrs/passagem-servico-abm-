import { readdir } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testRoots = ["src", "tests", "scripts"].map((directory) =>
  path.join(projectRoot, directory),
);
const testFiles = (await discoverProjectTests())
  .map((file) => path.relative(projectRoot, file).split(path.sep).join("/"))
  .sort();

if (testFiles.length === 0) {
  throw new Error(
    "Nenhum teste de domínio foi encontrado no projeto (*.test.{ts,tsx,js,jsx,mjs,cjs}, exceto testes de integração).",
  );
}

console.log(`Arquivos de teste de domínio encontrados: ${testFiles.length}`);
for (const file of testFiles) {
  console.log(`  ${file}`);
}

const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", ...testFiles],
  { cwd: projectRoot, stdio: "inherit" },
);

if (result.error) throw result.error;
if (result.signal) {
  console.error(`A execução dos testes foi encerrada pelo sinal ${result.signal}.`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}

async function discoverProjectTests() {
  const discovered = await Promise.all(
    testRoots.map(async (directory) => {
      try {
        await readdir(directory);
      } catch (error) {
        if (isMissingDirectory(error)) return [];
        throw error;
      }
      return discoverTests(directory);
    }),
  );
  return discovered.flat();
}

async function discoverTests(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nestedFiles = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return entry.name === "integration" ? [] : discoverTests(fullPath);
      }
      const relativePath = path
        .relative(projectRoot, fullPath)
        .split(path.sep)
        .join("/");
      if (
        entry.isFile() &&
        /\.test\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) &&
        !/\.integration\.test\./.test(relativePath)
      ) {
        return [fullPath];
      }
      return [];
    }),
  );
  return nestedFiles.flat();
}

function isMissingDirectory(error) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
