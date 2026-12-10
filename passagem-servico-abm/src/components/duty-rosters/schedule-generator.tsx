"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getSimulationEndDate,
  isUsableSimulationResult,
  type SimulationCandidateOption,
  type SimulationMode,
  type SimulationResult,
} from "@/lib/duty-rosters/simulation";
import {
  isGenerationJob,
  monitorGenerationJob,
  type GenerationJobResponse,
} from "@/lib/duty-rosters/generation-monitor";
import SaveGenerationButton from "@/components/duty-rosters/save-generation-button";

const jobStorageKey = "abm-scale-generation-job";

export default function ScheduleGenerator({
  onResult,
  onSelectDate,
  onSaved,
}: {
  onResult: (result: SimulationResult | null) => void;
  onSelectDate: (date: string) => void;
  onSaved: () => void;
}) {
  const [startDate, setStartDate] = useState("");
  const [mode, setMode] = useState<SimulationMode>("certified");
  const [candidates, setCandidates] = useState<SimulationCandidateOption[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateError, setCandidateError] = useState("");
  const [historyConfirmed, setHistoryConfirmed] = useState(false);
  const [jobId, setJobId] = useState(readStoredJobId);
  const [job, setJob] = useState<GenerationJobResponse | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [monitorPaused, setMonitorPaused] = useState(false);

  const endDate = useMemo(() => {
    if (!startDate) return "";
    try {
      return getSimulationEndDate(startDate);
    } catch {
      return "";
    }
  }, [startDate]);

  useEffect(() => {
    if (!startDate || !endDate) return;
    const controller = new AbortController();

    fetch(
      `/api/admin/scale-generation/candidates?startDate=${encodeURIComponent(startDate)}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok) throw new Error(readError(payload));
        if (!isRecord(payload) || !Array.isArray(payload.data)) {
          throw new Error("A API retornou uma lista de candidatos inválida.");
        }
        if (!payload.data.every(isCandidate)) {
          throw new Error("A API retornou um candidato com dados inválidos.");
        }
        setCandidates(payload.data);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setCandidateError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível consultar os militares fictícios.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingCandidates(false);
      });

    return () => controller.abort();
  }, [startDate, endDate]);

  useEffect(() => {
    if (!jobId || monitorPaused) return;
    return monitorGenerationJob(jobId, {
      onJob(nextJob) {
        setJob(nextJob);
        setError("");
        if (nextJob.status === "completed" && nextJob.result) {
          const usable = isUsableSimulationResult(nextJob.result);
          onResult(usable ? nextJob.result : null);
          if (usable) {
            onSelectDate(nextJob.result.period.startDate);
          } else {
            storeJobId("");
          }
          setJobId("");
        } else if (nextJob.status === "failed") {
          setError(nextJob.error ?? "A geração experimental falhou.");
          storeJobId("");
          setJobId("");
        }
      },
      onError(message, retrying) {
        setError(message);
        if (!retrying) setMonitorPaused(true);
      },
      onMissing(message) {
        setError(message);
        setJob(null);
        storeJobId("");
        setJobId("");
      },
    });
  }, [jobId, monitorPaused, onResult, onSelectDate]);

  function updateStartDate(value: string) {
    setStartDate(value);
    setCandidates([]);
    setLoadingCandidates(Boolean(value));
    setCandidateError("");
    setHistoryConfirmed(false);
    setJob(null);
    setError("");
    onResult(null);
  }

  async function generate() {
    setSubmitting(true);
    setError("");
    onResult(null);
    try {
      const response = await fetch("/api/admin/scale-generation/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startDate,
          mode,
          emptyHistoryConfirmed: historyConfirmed,
        }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      if (!isRecord(payload) || !isRecord(payload.data)) {
        throw new Error("A API não retornou o identificador da tarefa.");
      }
      if (!isGenerationJob(payload.data)) {
        throw new Error("A API retornou um identificador inválido.");
      }
      const newJob = payload.data;
      setJob(newJob);
      setJobId(newJob.id);
      storeJobId(newJob.id);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível iniciar a geração experimental.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const working =
    submitting || (Boolean(jobId) && !monitorPaused);

  return (
    <section
      aria-labelledby="schedule-generator-title"
      className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-5"
    >
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#356cf0]">
          Simulação experimental
        </p>
        <h2
          className="mt-1 text-lg font-bold text-[#17233a]"
          id="schedule-generator-title"
        >
          Gerar escala de dez dias
        </h2>
        <p className="mt-1 max-w-4xl text-xs leading-5 text-slate-600">
          O motor Python usa somente militares cujo nome de guerra começa por
          “FICTÍCIO”. O resultado pode ser salvo explicitamente como rascunho;
          isso não o publica nem registra serviços executados.
        </p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-slate-700">
          Data inicial
          <input
            className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            disabled={submitting || Boolean(jobId)}
            onChange={(event) => updateStartDate(event.target.value)}
            type="date"
            value={startDate}
          />
        </label>
        <div className="text-xs font-semibold text-slate-700">
          Período de dez dias
          <p className="mt-1.5 flex min-h-10 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-normal text-slate-700">
            {endDate ? `${formatDate(startDate)} a ${formatDate(endDate)}` : "—"}
          </p>
        </div>
        <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
          Modo do motor
          <select
            className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            disabled={submitting || Boolean(jobId)}
            onChange={(event) => {
              if (isSimulationMode(event.target.value)) {
                setMode(event.target.value);
              } else {
                setError("O modo de geração selecionado é inválido.");
              }
            }}
            value={mode}
          >
            <option value="certified">Certificado — política estrita</option>
            <option value="operational_provisional">
              Operacional provisório — não certificado
            </option>
          </select>
        </label>
      </div>

      <fieldset className="mt-4">
        <legend className="text-xs font-bold text-slate-800">
          Militares que concorrem automaticamente
        </legend>
        <p className="mt-1 text-xs leading-5 text-slate-600">
          Todos os militares fictícios ativos, habilitados e disponíveis para
          os dez dias concorrem. Quem tiver férias ou indisponibilidade que
          cruze qualquer dia do período fica fora do motor; registre essas
          datas em Férias e indisponibilidades.
        </p>
        {loadingCandidates ? (
          <p className="mt-2 text-xs text-slate-600" role="status">
            Consultando cadastro e habilitações...
          </p>
        ) : !startDate ? (
          <p className="mt-2 text-xs text-slate-600">
            Selecione uma data inicial para consultar os militares.
          </p>
        ) : candidateError ? (
          <p className="mt-2 text-xs font-medium text-red-700" role="alert">
            {candidateError}
          </p>
        ) : candidates.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs leading-5 text-slate-600">
            Nenhum militar fictício elegível e disponível foi encontrado para
            os dez dias. Confira as habilitações e as férias ou
            indisponibilidades cadastradas.
          </p>
        ) : (
          <ul className="mt-2 grid max-h-56 gap-2 overflow-y-auto rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
            {candidates.map((candidate) => (
              <li
                className="min-h-12 rounded-md p-2 text-xs"
                key={candidate.id}
              >
                <span className="block font-semibold text-slate-800">
                  {candidate.name} · {candidate.rank}
                </span>
                <span className="block text-slate-600">
                  {candidate.category === "officer" ? "Oficial" : "Praça"}
                  {" · "}
                  {candidate.canAuxiliary ? "Auxiliar" : ""}
                  {candidate.canAuxiliary && candidate.canDriver ? " e " : ""}
                  {candidate.canDriver ? "Condutor" : ""}
                  {" · ingresso "}
                  {formatDate(candidate.entryDate)}
                  {" · ref. "}
                  {candidate.id.slice(0, 8)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <label className="mt-4 flex cursor-pointer items-start gap-2 text-xs leading-5 text-amber-950">
        <input
          checked={historyConfirmed}
          disabled={submitting || Boolean(jobId)}
          onChange={(event) => setHistoryConfirmed(event.target.checked)}
          type="checkbox"
        />
        <span>
          Confirmo que os militares incluídos automaticamente são fictícios e
          aceito iniciar com histórico de justiça vazio. Esta simulação não
          representa planejamento operacional.
        </span>
      </label>

      {error ? (
        <p className="mt-3 text-xs font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {monitorPaused && jobId ? (
        <button
          className="mt-3 min-h-10 rounded-lg border border-blue-300 px-3 text-xs font-bold text-blue-900 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          onClick={() => {
            setError("");
            setMonitorPaused(false);
          }}
          type="button"
        >
          Retomar acompanhamento
        </button>
      ) : null}
      {working ? (
        <p className="mt-3 text-xs text-blue-900" role="status">
          {job?.status === "queued"
            ? "Geração na fila local..."
            : "Motor Python processando. Esta etapa pode levar mais de 30 segundos."}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
        <p className="text-xs text-slate-600">
          {candidates.length} militar(es) concorrerão automaticamente. O
          resultado existe somente enquanto estiver nesta demonstração local.
        </p>
        <button
          className="min-h-10 rounded-lg bg-[#172f58] px-4 text-xs font-bold text-white hover:bg-[#244574] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={
            submitting ||
            Boolean(jobId) ||
            loadingCandidates ||
            Boolean(candidateError) ||
            candidates.length === 0 ||
            !historyConfirmed ||
            !startDate
          }
          onClick={() => void generate()}
          type="button"
        >
          {working ? "Gerando..." : "Gerar escala experimental"}
        </button>
      </div>

      {job?.status === "completed" && job.result ? (
        <SimulationResultPanel
          result={job.result}
          generationJobId={job.id}
          onSaved={() => {
            storeJobId("");
            onSaved();
          }}
        />
      ) : null}
    </section>
  );
}

export function SimulationResultPanel({
  result,
  generationJobId,
  onSaved,
}: {
  result: SimulationResult;
  generationJobId?: string;
  onSaved?: () => void;
}) {
  const isOptimal =
    result.status === "FULLY_CERTIFIED_NUMERICALLY" &&
    result.engineStatus === "OPTIMAL";
  const isProvisional =
    result.status === "PROVISIONAL_VALID_SCALE" &&
    (result.engineStatus === "FEASIBLE" || result.engineStatus === "UNKNOWN");

  return (
    <section
      aria-labelledby="simulation-result-title"
      className="mt-5 border-t border-slate-200 pt-5"
    >
      <h3
        className="text-base font-bold text-[#17233a]"
        id="simulation-result-title"
      >
        Resultado da simulação
      </h3>
      <div
        className={`mt-3 rounded-lg border p-3 text-xs leading-5 ${
          isOptimal
            ? "border-emerald-200 bg-emerald-50 text-emerald-950"
            : isProvisional
              ? "border-amber-200 bg-amber-50 text-amber-950"
              : "border-red-200 bg-red-50 text-red-900"
        }`}
        role="status"
      >
        <p className="font-bold">
          {isOptimal
            ? "OPTIMAL — solução ótima certificada pelo motor"
            : isProvisional
              ? `${result.engineStatus} — escala válida, mas resultado provisório`
              : `Sem escala utilizável — ${result.engineStatus}`}
        </p>
        <p>
          PoC: {result.pocStatus}; modo:{" "}
          {result.mode === "certified"
            ? "certificado"
            : "operacional provisório"}
          ; última fase L1 certificada:{" "}
          {result.lastCertifiedPhase
            ? `${result.lastCertifiedPhase} — ${phaseLabel(result.lastCertifiedPhase)}`
            : "nenhuma"}
          .
        </p>
        <p>
          Resultado experimental; salvá-lo como rascunho não o publica, não
          altera o histórico oficial e não significa serviço executado.
        </p>
      </div>

      {isUsableSimulationResult(result) && generationJobId && onSaved ? (
        <SaveGenerationButton
          generationJobId={generationJobId}
          label="Salvar rascunho"
          onSaved={onSaved}
        />
      ) : null}

      {result.diagnostics.map((diagnostic, index) => (
        <p
          className="mt-2 text-xs text-red-800"
          key={`diagnostic-${index}`}
          role="alert"
        >
          {diagnostic}
        </p>
      ))}
      {result.warnings.map((warning, index) => (
        <p className="mt-2 text-xs text-amber-800" key={`warning-${index}`}>
          {warning}
        </p>
      ))}

      {isUsableSimulationResult(result) ? (
        <>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Data / dia</th>
                  <th className="py-2 pr-3 font-semibold">Auxiliar</th>
                  <th className="py-2 font-semibold">Condutor</th>
                </tr>
              </thead>
              <tbody>
                {result.days.map((day) => (
                  <tr className="border-b border-slate-100" key={day.date}>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      {formatDate(day.date)} · {weekday(day.date)}
                    </td>
                    <td className="py-2 pr-3 text-slate-800">
                      {day.auxiliary.name} · {day.auxiliary.rank}
                    </td>
                    <td className="py-2 text-slate-800">
                      {day.driver.name} · {day.driver.rank}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-5">
            <h4 className="text-xs font-bold text-slate-800">
              Serviços por militar e distribuição por função
            </h4>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[400px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Militar</th>
                    <th className="py-2 pr-3 font-semibold">Auxiliar</th>
                    <th className="py-2 pr-3 font-semibold">Condutor</th>
                    <th className="py-2 font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {result.counts.map((count) => (
                      <tr className="border-b border-slate-100" key={count.id}>
                        <td className="py-2 pr-3 text-slate-800">
                          {count.name} · {count.rank}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          {count.auxiliary}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          {count.driver}
                        </td>
                        <td className="py-2 font-semibold text-slate-800">
                          {count.total}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {Object.keys(result.phaseStatuses).length > 0 ? (
        <div className="mt-4">
          <h4 className="text-xs font-bold text-slate-800">
            Fases matemáticas do motor
          </h4>
          <ul className="mt-1 grid gap-1 text-xs text-slate-600 sm:grid-cols-2">
            {Object.entries(result.phaseStatuses).map(([phase, status]) => (
              <li key={phase}>
                {phaseLabelFromKey(phase)}: {status}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function isCandidate(value: unknown): value is SimulationCandidateOption {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.rank === "string" &&
    (value.category === "officer" || value.category === "enlisted") &&
    typeof value.entryDate === "string" &&
    typeof value.canAuxiliary === "boolean" &&
    typeof value.canDriver === "boolean"
  );
}

function isSimulationMode(value: string): value is SimulationMode {
  return value === "certified" || value === "operational_provisional";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readError(payload: unknown) {
  return isRecord(payload) && typeof payload.error === "string"
    ? payload.error
    : "A solicitação não foi concluída.";
}

function readStoredJobId() {
  try {
    return typeof window === "undefined"
      ? ""
      : window.sessionStorage.getItem(jobStorageKey) ?? "";
  } catch {
    return "";
  }
}

function storeJobId(id: string) {
  try {
    if (id) window.sessionStorage.setItem(jobStorageKey, id);
    else window.sessionStorage.removeItem(jobStorageKey);
  } catch {
    // Tracking remains available in memory when browser storage is disabled.
  }
}

function formatDate(value: string) {
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "UTC",
      }).format(date)
    : value;
}

function weekday(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(`${value}T12:00:00.000Z`));
}

function phaseLabel(phase: number) {
  return [
    "",
    "J1 — total acumulado",
    "J2 — distribuição por função",
    "J3 — total semanal",
    "J4 — funções semanais",
    "P8 — espaçamento",
  ][phase] ?? `fase ${phase}`;
}

function phaseLabelFromKey(key: string) {
  const labels: Record<string, string> = {
    total_accumulated: "J1 — total acumulado",
    functions_accumulated: "J2 — distribuição por função",
    total_weekly: "J3 — total semanal",
    functions_weekly: "J4 — funções semanais",
    spacing: "P8 — espaçamento",
  };
  return labels[key] ?? key;
}
