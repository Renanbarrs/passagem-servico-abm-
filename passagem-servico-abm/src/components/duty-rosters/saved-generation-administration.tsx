"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import type {
  SavedGenerationAdministrativeStatus,
  SavedGenerationDetail,
  SavedGenerationEvent,
  SavedGenerationExperimentalDecision,
} from "@/lib/duty-rosters/saved-generation-types";

const statusLabels: Record<SavedGenerationAdministrativeStatus, string> = {
  draft: "Rascunho",
  in_review: "Em revisão",
  awaiting_approval: "Aguardando aprovação",
  archived: "Arquivado",
};

export default function SavedGenerationAdministration({
  detail,
  events,
  onUpdated,
  canReview,
  canArchive,
  canAudit,
  canDecide,
}: {
  detail: SavedGenerationDetail;
  events: SavedGenerationEvent[];
  onUpdated: () => void;
  canReview: boolean;
  canArchive: boolean;
  canAudit: boolean;
  canDecide: boolean;
}) {
  const [observation, setObservation] = useState("");
  const [decisionJustification, setDecisionJustification] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function transition(toStatus: SavedGenerationAdministrativeStatus) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/admin/scale-generation/saved/${encodeURIComponent(detail.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toStatus,
            expectedVersion: detail.draftVersion,
            idempotencyKey: crypto.randomUUID(),
            observation: observation.trim() || null,
          }),
        },
      );
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      setObservation("");
      setMessage(
        `Estado atualizado para ${statusLabels[toStatus]}. A conta autenticada foi registrada; isso não representa aprovação institucional.`,
      );
      onUpdated();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível registrar a transição.",
      );
    } finally {
      setPending(false);
    }
  }

  async function decide(decision: SavedGenerationExperimentalDecision) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/admin/scale-generation/saved/${encodeURIComponent(detail.id)}/decision`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision,
            expectedVersion: detail.draftVersion,
            idempotencyKey: crypto.randomUUID(),
            justification: decisionJustification.trim(),
          }),
        },
      );
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      setDecisionJustification("");
      setMessage(
        decision === "approved"
          ? "Aprovação registrada somente na simulação; não houve publicação ou efeito institucional."
          : "Rejeição registrada somente na simulação; o rascunho e o resultado original foram preservados.",
      );
      onUpdated();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível registrar a decisão experimental.",
      );
    } finally {
      setPending(false);
    }
  }

  const status = detail.administrativeStatus;
  const canContinueReview =
    detail.preparation.snapshotIntegrity && status === "draft";
  const canAwaitApproval =
    detail.preparation.snapshotIntegrity && status === "in_review";

  return (
    <section
      aria-labelledby="administrative-review-title"
      className="mt-5 rounded-xl border border-blue-200 bg-blue-50/60 p-4"
    >
      <h4
        className="text-sm font-bold text-slate-900"
        id="administrative-review-title"
      >
        Revisão administrativa local
      </h4>
      <p className="mt-1 text-xs leading-5 text-slate-700">
        Operação de desenvolvimento com identidade autenticada. “Aguardando
        aprovação” não significa aprovado e nenhuma publicação está habilitada.
      </p>

      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <StatusItem label="Estado administrativo">
          {statusLabels[status]} (estado administrativo)
        </StatusItem>
        <StatusItem label="Decisão experimental">
          {experimentalDecisionLabel(detail.experimentalDecision)}
        </StatusItem>
        <StatusItem label="Versão administrativa">
          {detail.draftVersion}
        </StatusItem>
        <StatusItem label="Última transição">
          {formatTimestamp(detail.administrativeUpdatedAt)}
        </StatusItem>
        <StatusItem label="Versão do resultado original">
          {detail.resultVersion}
        </StatusItem>
        <StatusItem label="ID estável da geração">
          <span className="break-all font-mono">{detail.sourceJobId}</span>
        </StatusItem>
        <StatusItem label="Contexto">
          {detail.kind === "continuity"
            ? `Simulação sintética · cenário ${String(detail.generationContext.scenario ?? "não informado")}`
            : "Escala experimental ligada ao cadastro central"}
        </StatusItem>
      </dl>

      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
        <h5 className="text-xs font-bold text-slate-900">
          Verificações preparatórias — não liberam publicação
        </h5>
        <ul className="mt-2 grid gap-1.5 text-xs text-slate-700 sm:grid-cols-2">
          <PreparationItem
            label="UUIDs ligados ao cadastro central"
            ok={detail.preparation.linkedToCentralRegistry}
          />
          <PreparationItem
            label="Resultado experimental/fictício"
            ok={detail.preparation.experimental}
            goodWhen={false}
          />
          <PreparationItem
            label="Gerado com histórico K/B vazio"
            ok={detail.preparation.usesEmptyHistory}
            goodWhen={false}
          />
          <PreparationItem
            label="Resultado matemático provisório"
            ok={detail.preparation.provisional}
            goodWhen={false}
          />
          <li className="text-slate-700">
            Origem dos participantes:{" "}
            {participantOriginLabel(detail.preparation.participantOrigin)} (
            {detail.preparation.centralRegistryParticipantCount} do cadastro
            central; {detail.preparation.syntheticParticipantCount} participantes
            sintéticos.
          </li>
          <PreparationItem
            label={`Períodos sobrepostos: ${detail.preparation.periodConflictCount}`}
            ok={detail.preparation.periodConflictCount > 0}
            goodWhen={false}
          />
          <PreparationItem
            label={`Conflitos potenciais de descanso: ${detail.preparation.restConflictCount}`}
            ok={detail.preparation.restConflictCount > 0}
            goodWhen={false}
          />
          <PreparationItem
            label="Snapshot original íntegro"
            ok={detail.preparation.snapshotIntegrity}
          />
          <PreparationItem
            label="Histórico oficial pode estar desatualizado/não verificado"
            ok={detail.preparation.historyMayBeStale}
            goodWhen={false}
          />
          <PreparationItem
            label={
              detail.preparation.personnelMayHaveChanged
                ? "Cadastro de participante alterado desde a geração"
                : "Nenhuma alteração cadastral detectada desde a geração"
            }
            ok={detail.preparation.personnelMayHaveChanged}
            goodWhen={false}
          />
          <PreparationItem
            label="Pronto para aprovação experimental"
            ok={detail.preparation.experimentalApprovalReady}
          />
        </ul>
        {detail.preparation.experimentalApprovalBlockers.length ? (
          <p className="mt-2 text-xs leading-5 text-amber-900">
            Aprovação experimental bloqueada:{" "}
            {detail.preparation.experimentalApprovalBlockers.join(" ")}
          </p>
        ) : null}
        <p className="mt-2 text-[11px] leading-4 text-slate-600">
          Períodos sobrepostos e descanso são alertas informativos entre
          rascunhos locais ativos. Uma aprovação só pode ser registrada na
          simulação quando as verificações obrigatórias passam; nenhuma decisão
          altera o resultado matemático, K/B ou cria compromisso de serviço. A
          publicação institucional permanece desabilitada.
        </p>
      </div>

      {status !== "archived" && (canReview || canArchive) ? (
        <div className="mt-4">
          <label
            className="block text-xs font-semibold text-slate-800"
            htmlFor={`draft-observation-${detail.id}`}
          >
            Observação administrativa não sensível (opcional)
          </label>
          <textarea
            className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-500"
            id={`draft-observation-${detail.id}`}
            maxLength={1000}
            onChange={(event) => setObservation(event.target.value)}
            placeholder="Não inclua dados pessoais, médicos ou institucionais sensíveis."
            value={observation}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {canReview && status === "draft" ? (
              <button
                className="min-h-10 rounded-lg bg-[#172f58] px-3 text-xs font-bold text-white disabled:opacity-50"
                disabled={pending || !canContinueReview}
                onClick={() => void transition("in_review")}
                type="button"
              >
                Encaminhar para revisão
              </button>
            ) : null}
            {canReview && status === "in_review" ? (
              <button
                className="min-h-10 rounded-lg bg-[#172f58] px-3 text-xs font-bold text-white disabled:opacity-50"
                disabled={pending || !canAwaitApproval}
                onClick={() => void transition("awaiting_approval")}
                type="button"
              >
                Solicitar decisão experimental
              </button>
            ) : null}
            {canArchive ? (
              <button
                className="min-h-10 rounded-lg border border-slate-400 px-3 text-xs font-bold text-slate-800 disabled:opacity-50"
                disabled={pending}
                onClick={() => void transition("archived")}
                type="button"
              >
                Arquivar sem apagar
              </button>
            ) : null}
          </div>
        </div>
      ) : status === "archived" ? (
        <p className="mt-3 text-xs font-semibold text-slate-700">
          Registro arquivado. A versão original e o histórico de eventos foram
          preservados.
        </p>
      ) : (
        <p className="mt-3 text-xs text-slate-600">
          Sua conta pode consultar este registro, mas não tem permissão para
          alterar seu estado administrativo.
        </p>
      )}

      {status === "awaiting_approval" && canDecide ? (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <h5 className="text-xs font-bold text-amber-950">
            Decisão exclusivamente em simulação
          </h5>
          <p className="mt-1 text-xs leading-5 text-amber-900">
            Somente Administrador do Portal pode registrar a decisão. Ela não
            aprova institucionalmente, não publica a escala e não altera K/B.
          </p>
          {detail.experimentalDecision ? (
            <p className="mt-2 text-sm font-bold text-slate-900">
              {experimentalDecisionLabel(detail.experimentalDecision)}. A
              decisão e sua justificativa são imutáveis.
            </p>
          ) : (
            <>
              <label
                className="mt-3 block text-xs font-semibold text-slate-800"
                htmlFor={`decision-justification-${detail.id}`}
              >
                Justificativa da decisão (obrigatória)
              </label>
              <textarea
                className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-500"
                id={`decision-justification-${detail.id}`}
                maxLength={1000}
                minLength={10}
                onChange={(event) =>
                  setDecisionJustification(event.target.value)
                }
                placeholder="Informe o motivo da decisão experimental."
                value={decisionJustification}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className="min-h-10 rounded-lg bg-[#172f58] px-3 text-xs font-bold text-white disabled:opacity-50"
                  disabled={
                    pending ||
                    !detail.preparation.experimentalApprovalReady ||
                    decisionJustification.trim().length < 10
                  }
                  onClick={() => void decide("approved")}
                  type="button"
                >
                  Aprovar na simulação
                </button>
                <button
                  className="min-h-10 rounded-lg border border-slate-400 px-3 text-xs font-bold text-slate-800 disabled:opacity-50"
                  disabled={pending || decisionJustification.trim().length < 10}
                  onClick={() => void decide("rejected")}
                  type="button"
                >
                  Rejeitar na simulação
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mt-3 text-sm text-emerald-800" role="status">
          {message}
        </p>
      ) : null}

      {canAudit ? (
        <div className="mt-4 border-t border-blue-200 pt-3">
        <h5 className="text-xs font-bold text-slate-900">
          Histórico administrativo e decisório ({events.length})
        </h5>
        {events.length ? (
          <ol className="mt-2 space-y-2">
            {events.map((event) => (
              <li
                className="rounded-lg border border-slate-200 bg-white p-2 text-xs"
                key={event.id}
              >
                <p className="font-semibold text-slate-800">
                  {event.eventType === "status_transition"
                    ? `${statusLabels[event.previousStatus ?? "draft"]} → ${statusLabels[event.newStatus ?? "draft"]}`
                    : `Decisão experimental: ${event.decision === "approved" ? "aprovação" : "rejeição"}`}{" "}
                  ·{" "}
                  {formatTimestamp(event.occurredAt)}
                </p>
                <p className="mt-1 text-slate-600">
                  {event.actorKind === "authenticated"
                    ? `Responsável autenticado: ${event.actorLabel ?? "identidade não informada"}.`
                    : "Evento histórico de desenvolvimento local, sem identidade autenticada."}{" "}
                  Sem valor de aprovação institucional.
                </p>
                {event.observation ? (
                  <p className="mt-1 whitespace-pre-wrap text-slate-700">
                    {event.eventType === "experimental_decision"
                      ? "Justificativa"
                      : "Observação"}
                    : {event.observation}
                  </p>
                ) : null}
                {event.eventType === "experimental_decision" ? (
                  <p className="mt-1 text-slate-600">
                    Versão do rascunho: {event.expectedVersion}; decisão
                    exclusivamente experimental, sem valor institucional.
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1 text-xs text-slate-600">
            Nenhuma transição administrativa registrada.
          </p>
        )}
        </div>
      ) : (
        <p className="mt-4 border-t border-blue-200 pt-3 text-xs text-slate-600">
          A consulta de auditoria exige permissão específica.
        </p>
      )}
    </section>
  );
}

function StatusItem({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt className="font-semibold text-slate-600">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{children}</dd>
    </div>
  );
}

function PreparationItem({
  label,
  ok,
  goodWhen = true,
}: {
  label: string;
  ok: boolean;
  goodWhen?: boolean;
}) {
  const positive = ok === goodWhen;
  return (
    <li className={positive ? "text-emerald-800" : "text-amber-800"}>
      <span aria-hidden="true">{positive ? "✓" : "!"}</span>{" "}
      <span>{label}</span>
    </li>
  );
}

function formatTimestamp(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

function experimentalDecisionLabel(
  decision: SavedGenerationExperimentalDecision | null,
) {
  if (decision === "approved") {
    return "Aprovada na simulação (não institucional)";
  }
  if (decision === "rejected") {
    return "Rejeitada na simulação (não institucional)";
  }
  return "Ainda não registrada";
}

function participantOriginLabel(origin: string) {
  switch (origin) {
    case "central_registry":
      return "cadastro central";
    case "synthetic":
      return "sintética";
    case "mixed":
      return "mista";
    default:
      return "não identificada";
  }
}

function readError(value: unknown) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : "A operação administrativa falhou.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
