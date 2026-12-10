"use client";

import { useEffect, useState } from "react";
import { addDays, type ContinuityReport, type ExactValue } from "@/lib/duty-rosters/continuity";
import { isGenerationJob, monitorGenerationJob } from "@/lib/duty-rosters/generation-monitor";
import type { SimulationMode } from "@/lib/duty-rosters/simulation";
import SaveGenerationButton from "@/components/duty-rosters/save-generation-button";

const storageKey = "abm-continuity-job";
const field = "mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:opacity-50";
const button = "min-h-10 rounded-lg bg-[#172f58] px-4 text-xs font-bold text-white hover:bg-[#244574] disabled:cursor-not-allowed disabled:opacity-50";
const eventNames = { sale: "Venda voluntária", swap: "Permuta voluntária", medical: "Substituição médica" };
const dateLabel = (value: string) => value.split("-").reverse().join("/");

export default function ContinuitySimulation({
  onSaved,
}: {
  onSaved: () => void;
}) {
  const [startDate, setStartDate] = useState("");
  const [mode, setMode] = useState<SimulationMode>("operational_provisional");
  const [scenario, setScenario] = useState<"standard" | "changes">("changes");
  const [confirmed, setConfirmed] = useState(false);
  const [jobId, setJobId] = useState(readJobId);
  const [completedJobId, setCompletedJobId] = useState("");
  const [paused, setPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<ContinuityReport | null>(null);
  const busy = submitting || Boolean(jobId);

  useEffect(() => {
    if (!jobId || paused) return;
    return monitorGenerationJob(jobId, {
      onJob(job) {
        setError("");
        if (job.status === "completed") {
          if (job.historyResult) {
            setReport(job.historyResult);
            setCompletedJobId(job.id);
          } else {
            setError("A tarefa não contém um relatório de continuidade.");
            setCompletedJobId("");
            storeJobId("");
          }
          setJobId("");
        } else if (job.status === "failed") {
          setError(job.error ?? "O experimento falhou.");
          setJobId(""); setCompletedJobId(""); storeJobId("");
        }
      },
      onError(message, retrying) { setError(message); if (!retrying) setPaused(true); },
      onMissing(message) { setError(message); setJobId(""); setCompletedJobId(""); storeJobId(""); },
    });
  }, [jobId, paused]);

  async function generate() {
    setSubmitting(true); setError(""); setReport(null); setCompletedJobId(""); storeJobId("");
    try {
      const response = await fetch("/api/admin/scale-generation/continuity", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startDate, mode, scenario, confirmed }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      if (typeof payload !== "object" || payload === null || !("data" in payload) || !isGenerationJob(payload.data)) {
        throw new Error("A API retornou uma tarefa inválida.");
      }
      storeJobId(payload.data.id); setJobId(payload.data.id); setPaused(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível iniciar o experimento.");
    } finally { setSubmitting(false); }
  }

  function generationSaved() {
    storeJobId("");
    onSaved();
  }

  return (
    <section aria-labelledby="continuity-title" className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-6">
      <p className="text-[10px] font-bold uppercase tracking-widest text-blue-700">Laboratório de justiça acumulada</p>
      <h2 id="continuity-title" className="mt-1 text-lg font-bold text-[#17233a]">Simular três dezenas consecutivas</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Cada dezena é gerada, tem sua execução simulada e é encerrada antes da próxima.
        Expectativas, créditos de justiça e execuções seguem separados ao longo dos trinta dias.
        A turma é fictícia e independente do cadastro. Salvar cria apenas um rascunho experimental; não publica escalas.
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <label className="text-xs font-bold text-slate-700">Início dos trinta dias
          <input className={field} type="date" min="1900-01-01" max="9998-12-31" value={startDate} disabled={busy}
            onChange={(event) => setStartDate(event.target.value)} />
        </label>
        <label className="text-xs font-bold text-slate-700">Cenário de teste
          <select className={field} value={scenario} disabled={busy} onChange={(event) => setScenario(event.target.value === "standard" ? "standard" : "changes")}>
            <option value="changes">Férias, ingresso e alterações de serviço</option>
            <option value="standard">Turma estável, sem alterações</option>
          </select>
        </label>
        <label className="text-xs font-bold text-slate-700">Modo de geração
          <select className={field} value={mode} disabled={busy} onChange={(event) => setMode(event.target.value === "certified" ? "certified" : "operational_provisional")}>
            <option value="operational_provisional">Operacional provisório</option>
            <option value="certified">Certificado — política estrita</option>
          </select>
        </label>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-600">
        {scenario === "changes"
          ? "16 participantes iniciais; férias do 9º ao 13º dia, retorno no 14º e ingresso de um 17º militar no 15º. Na primeira dezena, o laboratório busca exemplos viáveis de venda, permuta e substituição médica."
          : "16 participantes durante os trinta dias, sem afastamentos ou alterações após a geração."}
        {" "}Este laboratório considera disponibilidade por dia. Venda e permuta mantêm o crédito original;
        substituição médica transfere crédito e execução ao substituto. São hipóteses do experimento.
      </p>
      <p className="mt-2 text-xs leading-5 text-slate-600">
        O modo provisório aceita uma escala operacional válida sem prova completa de ótimo do motor.
        A certificação das expectativas da PoC continua obrigatória. Qualquer bloqueio interrompe a sequência.
      </p>
      <label className="mt-4 flex items-start gap-2 text-xs leading-5 text-amber-950">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} />
        Confirmo o experimento fictício, iniciado com histórico vazio e encerramentos apenas simulados.
      </label>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {busy && !paused && <p role="status" className="mt-3 text-sm text-blue-900">Processando os períodos em sequência. Pode levar alguns minutos; o acompanhamento é retomado ao recarregar esta aba.</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <button className={button} type="button" disabled={busy || !confirmed || !startDate} onClick={() => void generate()}>
          {busy ? "Simulação em andamento…" : "Simular três dezenas"}
        </button>
        {paused && jobId && <button className={button} type="button" onClick={() => { setPaused(false); setError(""); }}>Retomar acompanhamento</button>}
      </div>
      {report && <ContinuityReportPanel key={`${report.startDate}-${report.elapsedSeconds}`} report={report}
        generationJobId={completedJobId} onSaved={generationSaved} />}
    </section>
  );
}

export function ContinuityReportPanel({
  report,
  generationJobId,
  onSaved,
}: {
  report: ContinuityReport;
  generationJobId?: string;
  onSaved?: () => void;
}) {
  const [selected, setSelected] = useState(report.periods.length - 1);
  const [role, setRole] = useState<"total" | "auxiliary" | "driver">("total");
  const period = report.periods[selected];
  const name = (id: string) => report.members.find((member) => member.id === id)?.name ?? id;
  return (
    <div className="mt-6 border-t border-slate-200 pt-5">
      <div role="status" className={`rounded-lg p-3 text-sm ${report.status === "COMPLETED" ? "bg-emerald-50 text-emerald-950" : "bg-amber-50 text-amber-950"}`}>
        <p className="font-bold">{report.status === "COMPLETED" ? "Três dezenas encerradas na simulação" : `Simulação interrompida na ${report.periods.length}ª dezena`}</p>
        <p>{report.closedPeriods}/3 encerramentos · {dateLabel(report.startDate)} a {dateLabel(report.endDate)} · {Math.round(report.elapsedSeconds)} s</p>
        <p>O relatório preserva os períodos concluídos. Reiniciar o servidor descarta as tarefas; baixe o relatório para guardar os resultados.</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2" aria-label="Período do demonstrativo">
        {report.periods.map((item, index) => <button key={item.index} type="button" aria-pressed={selected === index}
          className={`min-h-10 rounded-lg border px-3 text-xs font-semibold ${selected === index ? "border-blue-600 bg-blue-50 text-blue-900" : "border-slate-300 text-slate-700"}`}
          onClick={() => setSelected(index)}>Dezena {item.index} · {item.status === "CLOSED" ? "encerrada" : "bloqueada"}</button>)}
      </div>
      <h3 className="mt-4 font-bold text-slate-900">Demonstrativo acumulado até {dateLabel(period.endDate)}</h3>
      <p className="mt-1 text-xs leading-5 text-slate-600">
        {period.status === "BLOCKED" ? "Esta dezena não acrescentou expectativas, créditos ou execuções. " : ""}
        Saldo = créditos − expectativa. Positivo indica crédito acima da expectativa acumulada; negativo, abaixo.
        Os decimais são arredondados apenas na tela; passe o cursor no valor para ver a fração exata.
      </p>
      <label className="mt-3 block max-w-xs text-xs font-bold text-slate-700">Função do demonstrativo
        <select className={field} value={role} onChange={(event) => setRole(event.target.value as typeof role)}>
          <option value="total">Todas as funções</option><option value="auxiliary">Auxiliar</option><option value="driver">Condutor</option>
        </select>
      </label>
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Expectativa, crédito, execução e saldo por militar na dezena {period.index}</caption>
          <thead className="bg-slate-50 text-slate-700"><tr>{["Militar fictício", "Expectativa", "Créditos", "Execuções", "Saldo"].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3">{heading}</th>)}</tr></thead>
          <tbody>{period.after.map((row) => <tr key={row.memberId} className="border-t border-slate-100">
            <th scope="row" className="whitespace-nowrap px-3 py-2 font-medium text-slate-800">{row.name}</th>
            <td className="px-3 py-2 tabular-nums"><Exact value={row.expected[role]} /></td>
            <td className="px-3 py-2 tabular-nums">{row.credits[role]}</td><td className="px-3 py-2 tabular-nums">{row.executed[role]}</td>
            <td className="px-3 py-2 tabular-nums"><Exact value={row.balance[role]} /></td>
          </tr>)}</tbody>
        </table>
      </div>
      <details className="mt-4 text-xs leading-5 text-slate-700">
        <summary className="cursor-pointer font-bold">Conferir serviços e alterações desta dezena</summary>
        <p className="mt-2">Designado é o resultado original do motor; crédito e executor refletem as alterações simuladas.</p>
        {period.events.map((event) => <p className="mt-1" key={event.id}>{eventNames[event.kind]}: {event.slotId}{event.otherSlotId ? ` ↔ ${event.otherSlotId}` : ` → ${name(event.replacementId)}`}</p>)}
        {period.events.length === 0 && <p>Nenhuma alteração aplicada nesta dezena.</p>}
        <div className="mt-2 overflow-x-auto"><table className="w-full text-left">
          <thead><tr>{["Data / função", "Designado", "Crédito", "Executor"].map((label) => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
          <tbody>{period.services.map((service) => <tr className="border-t border-slate-100" key={service.slotId}>
            <td className="whitespace-nowrap p-2">{dateLabel(service.date)} · {service.role === "auxiliary" ? "Auxiliar" : "Condutor"}</td>
            {[service.designatedId, service.creditId, service.actualId].map((id, index) => <td className="p-2" key={index}>{name(id)}</td>)}
          </tr>)}</tbody>
        </table></div>
      </details>
      <details className="mt-3 text-xs leading-5 text-slate-700">
        <summary className="cursor-pointer font-bold">Validações e diagnóstico</summary>
        <p className="mt-2">Resultado original: {period.resultStatus}. Motor: {period.engineStatus}. PoC: {period.pocStatus}.</p>
        <p>CLARABEL interno: {period.masterSolverTolerance.toExponential()}; gap de certificação L2: {period.certificationGapTolerance}.</p>
        <p>A certificação descreve a escala original. As alterações passam por nova verificação de habilitação, disponibilidade e descanso; não recebem uma nova prova de ótimo.</p>
        <p>{period.duplicateCloseIgnored ? "Encerramento repetido: ignorado, sem duplicar saldos." : "Período bloqueado: histórico preservado."}</p>
        <p>Descanso: pelo menos três dias completos livres entre execuções, inclusive entre dezenas.</p>
        <p className="break-all">Histórico de entrada: {period.inputHash}</p><p className="break-all">Histórico de saída: {period.outputHash}</p>
        {period.diagnostics.map((item, index) => <p className="mt-1 text-amber-900" key={index}>{item}</p>)}
        <p>Férias no cenário com alterações: {dateLabel(addDays(report.startDate, 8))} a {dateLabel(addDays(report.startDate, 12))}; ingresso: {dateLabel(addDays(report.startDate, 14))}.</p>
      </details>
      {generationJobId && onSaved ? (
        <SaveGenerationButton
          generationJobId={generationJobId}
          label="Salvar simulação"
          onSaved={onSaved}
        />
      ) : null}
      <button className={`${button} mt-4`} type="button" onClick={() => download(report)}>Baixar relatório completo (JSON)</button>
    </div>
  );
}

function Exact({ value }: { value: ExactValue }) {
  return <span title={`${value.numerator}/${value.denominator}`}>{(value.numerator / value.denominator).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}</span>;
}
function download(report: ContinuityReport) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a"); anchor.href = url;
  anchor.download = `continuidade-${report.scenario}-${report.startDate}.json`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function readJobId() { try { return typeof window === "undefined" ? "" : sessionStorage.getItem(storageKey) ?? ""; } catch { return ""; } }
function storeJobId(id: string) { try { if (id) sessionStorage.setItem(storageKey, id); else sessionStorage.removeItem(storageKey); } catch { /* Recovery is optional. */ } }
function readError(value: unknown) {
  return typeof value === "object" && value !== null && "error" in value && typeof value.error === "string" ? value.error : "Não foi possível iniciar o experimento.";
}
