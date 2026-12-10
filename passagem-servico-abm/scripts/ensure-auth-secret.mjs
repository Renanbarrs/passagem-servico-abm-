import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import path from "node:path";

const localEnvPath = path.resolve(".env.local");
const environmentFiles = [localEnvPath, path.resolve(".env")];

if (process.env.BETTER_AUTH_SECRET?.trim()) {
  console.log("BETTER_AUTH_SECRET já está configurada; nenhum arquivo foi alterado.");
  process.exit(0);
}

for (const filePath of environmentFiles) {
  if (!existsSync(filePath)) continue;
  const contents = readFileSync(filePath, "utf8");
  const assignment = contents
    .split(/\r?\n/)
    .find((line) => /^BETTER_AUTH_SECRET\s*=/.test(line));
  if (assignment) {
    if (assignment.slice(assignment.indexOf("=") + 1).trim()) {
      console.log("BETTER_AUTH_SECRET já está configurada; nenhum arquivo foi alterado.");
      process.exit(0);
    }
    throw new Error(
      `${path.basename(filePath)} já declara BETTER_AUTH_SECRET vazia. Defina-a manualmente; o arquivo não foi alterado.`,
    );
  }
}

if (!existsSync(localEnvPath)) {
  throw new Error(
    "Crie .env.local a partir de .env.example antes de gerar o segredo local.",
  );
}

const contents = readFileSync(localEnvPath, "utf8");
const lineEnding = contents.includes("\r\n") ? "\r\n" : "\n";
const separator =
  contents.length > 0 && !contents.endsWith("\n") ? lineEnding : "";
const secret = randomBytes(32).toString("base64url");

appendFileSync(
  localEnvPath,
  `${separator}BETTER_AUTH_SECRET=${secret}${lineEnding}`,
  { mode: 0o600 },
);
console.log("Segredo aleatório criado em .env.local, sem exibi-lo ou sobrescrever outras variáveis.");
