import {
  hasUsableSimulationStatus,
  validateSimulationDays,
  type SimulationCandidate,
  type SimulationMode,
  type SimulationResult,
} from "@/lib/duty-rosters/simulation";

export type SimulationInput = {
  startDate: string;
  endDate: string;
  mode: SimulationMode;
  candidates: SimulationCandidate[];
};

export function normalizeWorkerResult(raw: unknown, input: SimulationInput): SimulationResult {
  if (!isRecord(raw)) {
    throw new Error("O motor retornou uma resposta inválida.");
  }
  const status = requireString(raw.status, "status");
  const pocStatus = requireString(raw.poc_status, "status da PoC");
  const engineStatus = requireString(raw.engine_status, "status do motor");
  const resultStatuses = new Set([
    "FULLY_CERTIFIED_NUMERICALLY",
    "PROVISIONAL_VALID_SCALE",
    "BLOCKED_POC_NOT_CERTIFIED",
    "BLOCKED_CONTRACT_MISMATCH",
    "BLOCKED_INVALID_MOTOR_REQUEST",
    "BLOCKED_ENGINE_VALIDATION",
    "MOTOR_INFEASIBLE_OR_INVALID",
    "NO_VALID_SCALE",
  ]);
  if (!resultStatuses.has(status)) {
    throw new Error("O motor retornou um resultado desconhecido.");
  }
  const engineStatuses = new Set([
    "NOT_RUN",
    "OPTIMAL",
    "FEASIBLE",
    "INFEASIBLE",
    "UNKNOWN",
    "MODEL_INVALID",
  ]);
  if (!engineStatuses.has(engineStatus)) {
    throw new Error("O motor retornou um status desconhecido.");
  }
  if (
    (status === "FULLY_CERTIFIED_NUMERICALLY" && engineStatus !== "OPTIMAL") ||
    (status === "PROVISIONAL_VALID_SCALE" &&
      engineStatus !== "FEASIBLE" &&
      engineStatus !== "UNKNOWN")
  ) {
    throw new Error("O status consolidado não corresponde ao status do motor.");
  }
  const usable = hasUsableSimulationStatus({ status, engineStatus });
  // A rejected result may retain assignments in the engine diagnostics.
  // They must never become calendar data, even if structurally valid.
  const validated = usable
    ? validateSimulationDays(raw.days, input.candidates, input.startDate, input.endDate)
    : { days: [], counts: [] };
  if (usable && validated.days.length !== 10) {
    throw new Error("O motor não preencheu as vinte vagas do período.");
  }

  const solver = isRecord(raw.solver) ? raw.solver : {};
  const phase = solver.last_certified_phase;
  if (
    phase !== undefined &&
    (typeof phase !== "number" ||
      !Number.isInteger(phase) ||
      phase < 0 ||
      phase > 5)
  ) {
    throw new Error("O motor retornou uma fase certificada inválida.");
  }
  const phaseStatuses = isRecord(solver.phase_statuses)
    ? Object.fromEntries(
        Object.entries(solver.phase_statuses).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : {};
  const timings = isRecord(raw.timings_seconds) ? raw.timings_seconds : {};

  return {
    status,
    pocStatus,
    engineStatus,
    mode: input.mode,
    period: { startDate: input.startDate, endDate: input.endDate },
    ...validated,
    lastCertifiedPhase:
      typeof phase === "number" && Number.isInteger(phase) && phase >= 0
        ? phase
        : 0,
    phaseStatuses,
    diagnostics: stringList(raw.diagnostics),
    warnings: stringList(raw.warnings),
    timingsSeconds: Object.fromEntries(
      Object.entries(timings).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === "number" &&
          Number.isFinite(entry[1]) &&
          entry[1] >= 0,
      ),
    ),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, label: string) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`O motor retornou ${label} inválido.`);
  }
  return value;
}

function stringList(value: unknown) {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error("O motor retornou uma lista de avisos ou diagnósticos inválida.");
  }
  return value;
}
