import "server-only";

import {
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { normalizeWorkerResult } from "@/lib/duty-rosters/simulation-result";
import { parseContinuityReport, type ContinuityInput, type ContinuityReport } from "@/lib/duty-rosters/continuity";
import {
  type SimulationCandidate,
  type SimulationMode,
  type SimulationResult,
} from "@/lib/duty-rosters/simulation";

export type GenerationJobStatus = "queued" | "running" | "completed" | "failed";

export type GenerationJob = {
  id: string;
  createdBy: string;
  status: GenerationJobStatus;
  createdAt: string;
  updatedAt: string;
  sourceSnapshotAt?: string;
  error?: string;
  result?: SimulationResult;
  historyResult?: ContinuityReport;
};

type ScaleJobInput = {
  startDate: string;
  endDate: string;
  mode: SimulationMode;
  candidates: SimulationCandidate[];
  sourceSnapshotAt: string;
};

type JobInput = ScaleJobInput | ContinuityInput;

const jobs = new Map<string, GenerationJob>();
let runningJobId: string | null = null;
const maxJobs = 12;
const maxOutputBytes = 4_000_000;

export class GenerationJobConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationJobConflictError";
  }
}

export function createGenerationJob(
  input: JobInput,
  createdBy: string,
): GenerationJob {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(createdBy)) {
    throw new Error("A tarefa de geração exige uma conta autenticada.");
  }
  pruneJobs();
  if (runningJobId) {
    throw new GenerationJobConflictError(
      "Já existe uma geração em andamento neste servidor local.",
    );
  }

  const now = new Date().toISOString();
  const job: GenerationJob = {
    id: randomUUID(),
    createdBy,
    status: "queued",
    createdAt: now,
    updatedAt: now,
    ...("sourceSnapshotAt" in input
      ? { sourceSnapshotAt: input.sourceSnapshotAt }
      : {}),
  };
  jobs.set(job.id, job);
  runningJobId = job.id;
  setImmediate(() => {
    void executeJob(job.id, input);
  });
  return job;
}

export function toPublicGenerationJob(job: GenerationJob) {
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.sourceSnapshotAt ? { sourceSnapshotAt: job.sourceSnapshotAt } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(job.result ? { result: job.result } : {}),
    ...(job.historyResult ? { historyResult: job.historyResult } : {}),
  };
}

export function getGenerationJob(id: string): GenerationJob | undefined {
  const job = jobs.get(id);
  return job ? { ...job } : undefined;
}

async function executeJob(id: string, input: JobInput) {
  const job = jobs.get(id);
  if (!job) return;
  updateJob(job, { status: "running" });
  try {
    const raw = await runPythonWorker(input);
    if (isContinuityInput(input)) {
      updateJob(job, { status: "completed", historyResult: parseContinuityReport(raw, input) });
    } else {
      updateJob(job, { status: "completed", result: normalizeWorkerResult(raw, input) });
    }
  } catch (error) {
    updateJob(job, {
      status: "failed",
      error:
        error instanceof Error
          ? error.message
          : "Não foi possível executar a geração experimental.",
    });
  } finally {
    if (runningJobId === id) runningJobId = null;
  }
}

function runPythonWorker(input: JobInput): Promise<unknown> {
  const continuity = isContinuityInput(input);
  const workerTimeoutMs = continuity ? 480_000 : 140_000;
  const projectRoot = path.resolve(process.cwd(), "..");
  const engineRoot = path.join(projectRoot, "escala-engine");
  const pythonExecutable = path.join(
    engineRoot,
    ".venv314",
    "Scripts",
    "python.exe",
  );
  if (!existsSync(pythonExecutable)) {
    return Promise.reject(
      new Error(
        "O Python do motor não foi encontrado. Confira escala-engine\\.venv314.",
      ),
    );
  }

  const child: ChildProcessWithoutNullStreams = spawn(
    pythonExecutable,
    ["-B", "-m", continuity ? "integration.continuity_worker" : "integration.portal_worker"],
    {
      cwd: engineRoot,
      windowsHide: true,
      env: {
        NODE_ENV: "development",
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        PYTHONUTF8: "1",
        PYTHONIOENCODING: "utf-8",
      },
      stdio: "pipe",
    },
  );

  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = setTimeout(() => {
      child.kill();
      finish(
        () =>
          reject(
            new Error(
              `A geração excedeu o limite local de ${workerTimeoutMs / 1000} segundos.`,
            ),
          ),
      );
    }, workerTimeoutMs);

    function finish(action: () => void) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      action();
    }

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout, "utf8") > maxOutputBytes) {
        child.kill();
        finish(() =>
          reject(new Error("O resultado do motor excedeu o limite permitido.")),
        );
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (Buffer.byteLength(stderr, "utf8") > maxOutputBytes) {
        stderr = stderr.slice(-maxOutputBytes);
      }
    });
    child.on("error", () => {
      finish(() =>
        reject(
          new Error(
            "Não foi possível iniciar o motor Python local. Confira o ambiente .venv314.",
          ),
        ),
      );
    });
    child.on("close", (code) => {
      finish(() => {
        if (code !== 0) {
          if (stderr.trim()) {
            console.error(
              "Falha no worker local de geração de escalas:",
              stderr.slice(-2_000),
            );
          }
          const workerError = parseWorkerError(stdout);
          reject(
            new Error(
              workerError ??
                "O motor Python encerrou sem produzir um resultado válido.",
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(
            new Error("O motor Python retornou uma resposta JSON inválida."),
          );
        }
      });
    });
    child.stdin.end(
      JSON.stringify(isContinuityInput(input) ? {
        start_date: input.startDate, mode: input.mode, scenario: input.scenario,
      } : {
        start_date: input.startDate,
        end_date: input.endDate,
        mode: input.mode,
        members: input.candidates.map((candidate) => ({
          id: candidate.id,
          name: candidate.name,
          can_auxiliary: candidate.canAuxiliary,
          can_driver: candidate.canDriver,
          entry_date: candidate.entryDate,
        })),
        unavailabilities: input.candidates.flatMap((candidate) =>
          candidate.unavailabilities.map((item) => ({
            member_id: candidate.id,
            start_date: item.startDate,
            end_date: item.endDate,
          })),
        ),
      }),
      "utf8",
    );
  });
}

function isContinuityInput(input: JobInput): input is ContinuityInput {
  return "kind" in input && input.kind === "continuity";
}

function parseWorkerError(stdout: string): string | undefined {
  try {
    const payload: unknown = JSON.parse(stdout);
    return isRecord(payload) && typeof payload.error === "string"
      ? payload.error
      : undefined;
  } catch {
    return undefined;
  }
}

function updateJob(job: GenerationJob, changes: Partial<GenerationJob>) {
  Object.assign(job, changes, { updatedAt: new Date().toISOString() });
}

function pruneJobs() {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (
      id !== runningJobId &&
      new Date(job.updatedAt).getTime() < cutoff
    ) {
      jobs.delete(id);
    }
  }
  while (jobs.size >= maxJobs) {
    const oldest = [...jobs.values()].find((job) => job.id !== runningJobId);
    if (!oldest) return;
    jobs.delete(oldest.id);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
