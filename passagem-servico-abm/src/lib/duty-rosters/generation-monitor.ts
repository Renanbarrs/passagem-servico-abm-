import type { SimulationResult } from "@/lib/duty-rosters/simulation";
import { isContinuityReport, type ContinuityReport } from "@/lib/duty-rosters/continuity";

export type GenerationJobResponse = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  error?: string;
  result?: SimulationResult;
  historyResult?: ContinuityReport;
};

type MonitorCallbacks = {
  onJob: (job: GenerationJobResponse) => void;
  onError: (message: string, retrying: boolean) => void;
  onMissing: (message: string) => void;
};

type MonitorDependencies = {
  fetch: typeof fetch;
  schedule: (callback: () => void, delayMs: number) => () => void;
};

const defaultDependencies: MonitorDependencies = {
  fetch: (...args) => fetch(...args),
  schedule(callback, delayMs) {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
};

export function monitorGenerationJob(
  jobId: string,
  callbacks: MonitorCallbacks,
  dependencies: MonitorDependencies = defaultDependencies,
): () => void {
  let active = true;
  let failures = 0;
  let cancelTimer: (() => void) | undefined;
  const controller = new AbortController();

  async function poll() {
    try {
      const response = await dependencies.fetch(
        `/api/admin/scale-generation/jobs/${encodeURIComponent(jobId)}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!active) return;
      if (response.status === 404 || response.status === 410) {
        callbacks.onMissing("Tarefa não encontrada ou expirada. Você pode iniciar uma nova geração.");
        return;
      }
      const payload: unknown = await response.json();
      if (!active) return;
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Não foi possível consultar a tarefa.",
        );
      }
      if (!isRecord(payload) || !isGenerationJob(payload.data) || payload.data.id !== jobId) {
        throw new Error("A resposta do acompanhamento da tarefa é inválida.");
      }
      failures = 0;
      callbacks.onJob(payload.data);
      if (payload.data.status === "queued" || payload.data.status === "running") {
        cancelTimer = dependencies.schedule(() => void poll(), 1000);
      }
    } catch (cause: unknown) {
      if (!active) return;
      failures += 1;
      const retrying = failures < 3;
      const message = cause instanceof Error
        ? cause.message
        : "Não foi possível recuperar o estado da tarefa.";
      callbacks.onError(
        `${message} ${retrying
          ? "Tentando novamente automaticamente…"
          : "O acompanhamento foi pausado; a geração pode continuar no servidor. Use Retomar acompanhamento."}`,
        retrying,
      );
      if (retrying) {
        cancelTimer = dependencies.schedule(() => void poll(), failures * 1000);
      }
    }
  }

  void poll();
  return () => {
    active = false;
    controller.abort();
    cancelTimer?.();
  };
}

export function isGenerationJob(value: unknown): value is GenerationJobResponse {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    ["queued", "running", "completed", "failed"].includes(String(value.status)) &&
    (value.error === undefined || typeof value.error === "string") &&
    (value.status !== "completed" || value.result !== undefined || value.historyResult !== undefined) &&
    !(value.result !== undefined && value.historyResult !== undefined) &&
    (value.result === undefined || isSimulationResult(value.result)) &&
    (value.historyResult === undefined || isContinuityReport(value.historyResult))
  );
}

function isSimulationResult(value: unknown): value is SimulationResult {
  return (
    isRecord(value) &&
    ["status", "pocStatus", "engineStatus"].every((key) => typeof value[key] === "string") &&
    (value.mode === "certified" || value.mode === "operational_provisional") &&
    isRecord(value.period) &&
    typeof value.period.startDate === "string" &&
    typeof value.period.endDate === "string" &&
    Array.isArray(value.days) &&
    value.days.every((day) => isRecord(day) && typeof day.date === "string" &&
      isParticipant(day.auxiliary) && isParticipant(day.driver)) &&
    Array.isArray(value.counts) &&
    value.counts.every((count) => isParticipant(count) && isRecord(count) &&
      ["auxiliary", "driver", "total"].every((key) =>
        typeof count[key] === "number" && Number.isSafeInteger(count[key]) && count[key] >= 0)) &&
    typeof value.lastCertifiedPhase === "number" &&
    Number.isInteger(value.lastCertifiedPhase) &&
    value.lastCertifiedPhase >= 0 && value.lastCertifiedPhase <= 5 &&
    isRecord(value.phaseStatuses) &&
    Object.values(value.phaseStatuses).every((status) => typeof status === "string") &&
    Array.isArray(value.diagnostics) && value.diagnostics.every((item) => typeof item === "string") &&
    Array.isArray(value.warnings) && value.warnings.every((item) => typeof item === "string") &&
    isRecord(value.timingsSeconds) &&
    Object.values(value.timingsSeconds).every((time) =>
      typeof time === "number" && Number.isFinite(time) && time >= 0)
  );
}

function isParticipant(value: unknown): boolean {
  return isRecord(value) &&
    ["id", "name", "rank"].every((key) => typeof value[key] === "string") &&
    (value.category === "officer" || value.category === "enlisted");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
