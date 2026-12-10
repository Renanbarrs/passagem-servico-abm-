import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const databaseUrl = process.env.DATABASE_URL;
const allowedDatabase = {
  host: "127.0.0.1",
  port: "54329",
  name: "portal_abm_dev",
};
const apiBaseUrl = "http://127.0.0.1:3000";
const warNamePrefix = "FICTÍCIO ETAPA11C-";
const entryDate = "2020-01-01";
const expectedConfirmation = "CRIAR ETAPA11C";
const flags = new Set(process.argv.slice(2));
const applyChanges = flags.has("--apply");
const allowExistingRecords = flags.has("--allow-existing-records");

for (const flag of flags) {
  if (flag !== "--apply" && flag !== "--allow-existing-records") {
    throw new Error(`Opção desconhecida: ${flag}`);
  }
}

if (!databaseUrl) {
  throw new Error("DATABASE_URL não está configurada em .env.local.");
}

const parsedDatabaseUrl = new URL(databaseUrl);
if (
  !["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol) ||
  parsedDatabaseUrl.hostname !== allowedDatabase.host ||
  parsedDatabaseUrl.port !== allowedDatabase.port ||
  parsedDatabaseUrl.pathname !== `/${allowedDatabase.name}` ||
  process.env.ABM_DEV_ADMIN_ENABLED !== "true"
) {
  throw new Error(
    "O procedimento aceita somente o PostgreSQL local portal_abm_dev em 127.0.0.1:54329 com a administração local ativada.",
  );
}

const periodStart = getBelemDate();
const periodEnd = addDays(periodStart, 9);
const expectedPersonnel = Array.from({ length: 16 }, (_, index) => {
  const sequence = String(index + 1).padStart(2, "0");
  return {
    fullName: `Militar fictício de teste Etapa 11C ${sequence}`,
    warName: `${warNamePrefix}${sequence}`,
    rank: "Soldado",
    functionalId: null,
    entryDate,
    active: true,
    eligibility: {
      canAuxiliary: true,
      canDriver: index < 14,
    },
  };
});

const personnelPayload = await requestJson("/api/admin/personnel");
const personnel = requireDataArray(personnelPayload, "cadastro de militares");
const unavailabilityPayload = await requestJson("/api/admin/unavailabilities");
const unavailabilities = requireDataArray(
  unavailabilityPayload,
  "indisponibilidades",
);
const seedRecords = personnel.filter((record) =>
  record.warName.startsWith(warNamePrefix),
);
const otherRecordCount = personnel.length - seedRecords.length;
const missingPersonnel = validateExistingSeed(seedRecords);
ensureNoSeedUnavailableDuringPeriod(seedRecords, unavailabilities);

console.log(`Banco local validado: ${allowedDatabase.name}`);
console.log(`Período de teste sugerido: ${periodStart} a ${periodEnd}`);
console.log(`Registros já encontrados com o prefixo de teste: ${seedRecords.length}`);
console.log(`Registros fora do conjunto de teste, preservados: ${otherRecordCount}`);
console.log(`Novos militares a cadastrar: ${missingPersonnel.length}`);
console.log("Conjunto: 14 habilitados para Auxiliar e Condutor; 2 só para Auxiliar.");

if (!applyChanges) {
  console.log("Prévia somente leitura. Nenhum dado foi alterado.");
  if (missingPersonnel.length === 0) {
    console.log("O conjunto de 16 registros já está completo; nenhuma inserção é necessária.");
  } else if (otherRecordCount > 0) {
    console.log(
      "Para aplicar, confirme que os registros existentes são fictícios e use --allow-existing-records.",
    );
  }
  if (missingPersonnel.length > 0) {
    console.log(
      "Após revisar, use --apply; o procedimento pedirá uma confirmação digitada.",
    );
  }
} else if (missingPersonnel.length === 0) {
  console.log("Os 16 registros de teste já existem e estão válidos; nada a inserir.");
} else {
  if (otherRecordCount > 0 && !allowExistingRecords) {
    throw new Error(
      "Há registros fora do conjunto de teste. Confirme que são fictícios e inclua --allow-existing-records; eles não serão alterados.",
    );
  }

  const readline = createInterface({ input: stdin, output: stdout });
  let answer;
  try {
    answer = await readline.question(
      `Digite "${expectedConfirmation}" para inserir somente os ${missingPersonnel.length} registros faltantes no banco local: `,
    );
  } finally {
    readline.close();
  }

  if (answer.trim() !== expectedConfirmation) {
    throw new Error("Confirmação não reconhecida. Nenhum registro foi inserido.");
  }

  for (const input of missingPersonnel) {
    const response = await requestJson("/api/admin/personnel", {
      method: "POST",
      body: JSON.stringify(input),
    });
    const saved = requireDataRecord(response, "cadastro de militar");
    if (
      typeof saved.id !== "string" ||
      !isUuid(saved.id) ||
      saved.warName !== input.warName
    ) {
      throw new Error(
        "A API retornou um cadastro diferente do esperado; interrompi a execução.",
      );
    }
  }

  console.log(`Inseridos ${missingPersonnel.length} militares fictícios.`);
}

if (applyChanges || seedRecords.length === expectedPersonnel.length) {
  await verifyEligibleCandidates();
}

async function requestJson(path, init = {}) {
  let response;
  try {
    response = await fetch(new URL(path, apiBaseUrl), {
      ...init,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new Error(
      "Não consegui acessar o Portal em http://127.0.0.1:3000. Inicie npm.cmd run dev e tente novamente.",
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`A API local respondeu sem JSON válido (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(
      typeof payload.error === "string"
        ? `A API local recusou a operação (HTTP ${response.status}): ${payload.error}`
        : `A API local recusou a operação (HTTP ${response.status}).`,
    );
  }
  return payload;
}

function requireDataArray(payload, label) {
  if (!payload || !Array.isArray(payload.data)) {
    throw new Error(`A consulta de ${label} retornou formato inválido.`);
  }
  return payload.data;
}

function requireDataRecord(payload, label) {
  if (!payload || !payload.data || typeof payload.data !== "object") {
    throw new Error(`A resposta de ${label} retornou formato inválido.`);
  }
  return payload.data;
}

function validateExistingSeed(records) {
  const byWarName = new Map();
  for (const record of records) {
    if (byWarName.has(record.warName)) {
      throw new Error(
        "Há nomes de guerra de teste duplicados. Nenhum cadastro foi alterado; revise-os manualmente.",
      );
    }
    byWarName.set(record.warName, record);
  }

  const expectedNames = new Set(expectedPersonnel.map((person) => person.warName));
  if (records.some((record) => !expectedNames.has(record.warName))) {
    throw new Error(
      "O prefixo reservado já está sendo usado por registros não pertencentes a este conjunto. Nenhum cadastro foi alterado.",
    );
  }

  return expectedPersonnel.filter((expected) => {
    const existing = byWarName.get(expected.warName);
    if (!existing) return true;
    const eligibility = existing.eligibility;
    const matches =
      existing.fullName === expected.fullName &&
      existing.rank === expected.rank &&
      existing.entryDate === expected.entryDate &&
      existing.active === true &&
      eligibility?.canAuxiliary === expected.eligibility.canAuxiliary &&
      eligibility?.canDriver === expected.eligibility.canDriver &&
      typeof eligibility.validFrom === "string" &&
      eligibility.validFrom <= periodStart &&
      eligibility.validUntil === null;
    if (!matches) {
      throw new Error(
        "Um registro do conjunto de teste diverge dos dados esperados. Não alterei nem substituí registros existentes.",
      );
    }
    return false;
  });
}

function ensureNoSeedUnavailableDuringPeriod(records, allUnavailabilities) {
  const ids = new Set(records.map((record) => record.id));
  const hasConflict = allUnavailabilities.some(
    (item) =>
      ids.has(item.personnelId) &&
      item.status === "active" &&
      item.startDate <= periodEnd &&
      item.endDate >= periodStart,
  );
  if (hasConflict) {
    throw new Error(
      "Um registro de teste já tem indisponibilidade no período sugerido. Nenhum cadastro foi alterado.",
    );
  }
}

async function verifyEligibleCandidates() {
  const currentPersonnelPayload = await requestJson("/api/admin/personnel");
  const currentPersonnel = requireDataArray(
    currentPersonnelPayload,
    "cadastro de militares após a preparação",
  );
  const payload = await requestJson(
    `/api/admin/scale-generation/candidates?startDate=${encodeURIComponent(periodStart)}`,
  );
  const candidates = requireDataArray(payload, "candidatos da simulação");
  const expectedIds = new Set(
    currentPersonnel
      .filter((record) => record.warName.startsWith(warNamePrefix))
      .map((record) => record.id),
  );
  const matchesExpectedSet =
    candidates.length === expectedPersonnel.length &&
    candidates.every((candidate) => expectedIds.has(candidate.id));
  const auxiliaryCount = candidates.filter(
    (candidate) => candidate.canAuxiliary,
  ).length;
  const driverCount = candidates.filter((candidate) => candidate.canDriver).length;

  if (
    !matchesExpectedSet ||
    auxiliaryCount !== 16 ||
    driverCount !== 14
  ) {
    throw new Error(
      `A consulta de elegibilidade retornou ${candidates.length} candidato(s), ${auxiliaryCount} para Auxiliar e ${driverCount} para Condutor; esperados 16, 16 e 14.`,
    );
  }
  console.log(
    "Consulta PostgreSQL confirmada: 16 candidatos elegíveis (16 Auxiliares, 14 Condutores), sem indisponibilidades no período.",
  );
}

function getBelemDate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Belem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}
