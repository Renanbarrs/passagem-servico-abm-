"use client";

import { useEffect, useState } from "react";
import { ContinuityReportPanel } from "@/components/duty-rosters/continuity-simulation";
import { SimulationResultPanel } from "@/components/duty-rosters/schedule-generator";
import { isGenerationJob } from "@/lib/duty-rosters/generation-monitor";
import type {
  SavedGenerationAssignment,
  SavedGenerationDetail,
  SavedGenerationEvent,
  SavedGenerationSummary,
} from "@/lib/duty-rosters/saved-generation-types";
import SavedGenerationAdministration from "@/components/duty-rosters/saved-generation-administration";
import { authClient } from "@/lib/auth-client";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";

export default function SavedGenerations({
  revision,
}: {
  revision: number;
}) {
  const { data: session } = authClient.useSession();
  const canReview = hasPortalPermission(
    session?.user.role,
    portalPermissions.dutyRoster.review,
  );
  const canArchive = hasPortalPermission(
    session?.user.role,
    portalPermissions.dutyRoster.archive,
  );
  const canAudit = hasPortalPermission(
    session?.user.role,
    portalPermissions.dutyRoster.audit,
  );
  const canDecide = hasPortalPermission(
    session?.user.role,
    portalPermissions.dutyRoster.decideExperimental,
  );
  const [items, setItems] = useState<SavedGenerationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<SavedGenerationDetail | null>(null);
  const [events, setEvents] = useState<SavedGenerationEvent[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/scale-generation/saved", {
      cache: "no-store",
    })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok) throw new Error(readError(payload));
        if (
          !isRecord(payload) ||
          !Array.isArray(payload.data) ||
          !payload.data.every(isSavedGenerationSummary)
        ) {
          throw new Error("A API retornou uma lista de rascunhos inválida.");
        }
        if (active) {
          setError("");
          setItems(payload.data);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível consultar os rascunhos salvos.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision, refresh]);

  async function open(id: string) {
    setSelectedId(id);
    setDetail(null);
    setEvents([]);
    setDetailLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/admin/scale-generation/saved/${encodeURIComponent(id)}`,
        { cache: "no-store" },
      );
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload));
      if (!isRecord(payload) || !isSavedGenerationDetail(payload.data)) {
        throw new Error("O rascunho recuperado não corresponde ao contrato salvo.");
      }
      let eventRows: SavedGenerationEvent[] = [];
      if (canAudit) {
        const eventResponse = await fetch(
          `/api/admin/scale-generation/saved/${encodeURIComponent(id)}/events`,
          { cache: "no-store" },
        );
        const eventPayload: unknown = await eventResponse.json();
        if (!eventResponse.ok) throw new Error(readError(eventPayload));
        if (
          !isRecord(eventPayload) ||
          !Array.isArray(eventPayload.data) ||
          !eventPayload.data.every(isSavedGenerationEvent)
        ) {
          throw new Error("O histórico administrativo recuperado é inválido.");
        }
        eventRows = eventPayload.data;
      }
      setDetail(payload.data);
      setEvents(eventRows);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível recuperar o rascunho.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="saved-generations-title"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#356cf0]">
            PostgreSQL local
          </p>
          <h2
            className="mt-1 text-lg font-bold text-[#17233a]"
            id="saved-generations-title"
          >
            Rascunhos e simulações salvos
          </h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600">
            Registros fictícios de desenvolvimento. Estados administrativos
            locais não aprovam nem publicam escalas e não atualizam K/B ou
            execuções oficiais.
          </p>
        </div>
        <button
          className="min-h-10 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          onClick={() => {
            setLoading(true);
            setError("");
            setRefresh((value) => value + 1);
          }}
          type="button"
        >
          Atualizar lista
        </button>
      </div>

      {error ? (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p className="mt-3 text-sm text-slate-600" role="status">
          Consultando rascunhos no PostgreSQL...
        </p>
      ) : items.length === 0 && !error ? (
        <p className="mt-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
          Ainda não há rascunhos ou simulações salvos.
        </p>
      ) : null}

      {items.length > 0 ? (
        <ul className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {items.map((item) => (
            <li className="p-3" key={item.id}>
              <button
                aria-expanded={selectedId === item.id && Boolean(detail)}
                className="w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                onClick={() => void open(item.id)}
                type="button"
              >
                <span className="block text-sm font-bold text-slate-900">
                  {item.kind === "continuity"
                    ? `Simulação de ${item.periodCount} dezenas`
                    : "Rascunho de escala"}
                  {" · "}
                  {formatDate(item.startDate)} a {formatDate(item.endDate)}
                </span>
                <span className="mt-1 block text-xs text-slate-600">
                  Salvo em {formatTimestamp(item.savedAt)} ·{" "}
                  {item.ownerLabel ?? "sem proprietário histórico"} ·{" "}
                  {item.canEdit ? "editável pela sua conta" : "somente leitura"} ·{" "}
                  {item.serviceCount} designações · status matemático{" "}
                  {item.mathematicalStatus} · fase certificada{" "}
                  {item.lastCertifiedPhase}
                </span>
                <span className="mt-1 block text-xs font-semibold text-amber-800">
                  {administrativeStatusLabel(item.administrativeStatus)}
                  {item.experimentalDecision
                    ? ` · decisão experimental ${
                        item.experimentalDecision === "approved"
                          ? "aprovada"
                          : "rejeitada"
                      } (não institucional)`
                    : item.administrativeStatus === "awaiting_approval"
                      ? " · aguardando decisão experimental"
                      : ""}
                  {" · fictício · não publicado"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {detailLoading ? (
        <p className="mt-4 text-sm text-blue-900" role="status">
          Recuperando resultado e designações salvas...
        </p>
      ) : null}
      {detail ? (
        <SavedGenerationDetailView
          canArchive={canArchive && detail.canEdit}
          canAudit={canAudit}
          canDecide={canDecide && detail.canEdit}
          canReview={canReview && detail.canEdit}
          detail={detail}
          events={events}
          onAdministrativeUpdate={() => {
            setRefresh((value) => value + 1);
            void open(detail.id);
          }}
        />
      ) : null}
    </section>
  );
}

function SavedGenerationDetailView({
  detail,
  events,
  onAdministrativeUpdate,
  canReview,
  canArchive,
  canAudit,
  canDecide,
}: {
  detail: SavedGenerationDetail;
  events: SavedGenerationEvent[];
  onAdministrativeUpdate: () => void;
  canReview: boolean;
  canArchive: boolean;
  canAudit: boolean;
  canDecide: boolean;
}) {
  return (
    <div className="mt-5 border-t border-slate-200 pt-4">
      <h3 className="text-sm font-bold text-slate-900">
        Resultado recuperado do PostgreSQL
      </h3>
      <p className="mt-1 text-xs leading-5 text-slate-600">
        Estado: {detail.administrativeStatus}; execução:{" "}
        {detail.generationStatus}; qualidade: {detail.mathematicalStatus};
        modo {detail.mode}; contrato {detail.contractVersion}.
      </p>
      <SavedGenerationAdministration
        canArchive={canArchive}
        canAudit={canAudit}
        canReview={canReview}
        canDecide={canDecide}
        detail={detail}
        events={events}
        onUpdated={onAdministrativeUpdate}
      />
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[560px] text-left text-xs">
          <caption className="sr-only">
            Designações e snapshots recuperados do banco
          </caption>
          <thead className="bg-slate-50 text-slate-700">
            <tr>
              {["Dezena", "Data / função", "Militar salvo", "Posto/graduação", "UUID"].map(
                (heading) => (
                  <th className="whitespace-nowrap px-3 py-2" key={heading}>
                    {heading}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {detail.assignments.map((assignment) => (
              <SavedAssignmentRow
                assignment={assignment}
                key={`${assignment.periodIndex}-${assignment.date}-${assignment.role}`}
              />
            ))}
          </tbody>
        </table>
      </div>
      {detail.kind === "scale" ? (
        <SimulationResultPanel result={detail.result} />
      ) : (
        <ContinuityReportPanel report={detail.result} />
      )}
    </div>
  );
}

function SavedAssignmentRow({
  assignment,
}: {
  assignment: SavedGenerationAssignment;
}) {
  return (
    <tr className="border-t border-slate-100">
      <td className="px-3 py-2">{assignment.periodIndex}</td>
      <td className="whitespace-nowrap px-3 py-2">
        {formatDate(assignment.date)} ·{" "}
        {assignment.role === "auxiliary" ? "Auxiliar" : "Condutor"}
      </td>
      <td className="px-3 py-2">
        {assignment.nameSnapshot}
        <span className="ml-1 text-[10px] text-slate-500">
          ({assignment.participantSource === "synthetic" ? "sintético" : "cadastro"})
        </span>
      </td>
      <td className="px-3 py-2">{assignment.rankSnapshot ?? "—"}</td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px]">
        {assignment.personnelId ?? assignment.participantRef}
      </td>
    </tr>
  );
}

function isSavedGenerationSummary(
  value: unknown,
): value is SavedGenerationSummary & Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.canEdit === "boolean" &&
    (value.ownerLabel === null || typeof value.ownerLabel === "string") &&
    typeof value.sourceJobId === "string" &&
    Number.isInteger(value.resultVersion) &&
    Number(value.resultVersion) >= 1 &&
    (value.supersedesDraftId === null ||
      typeof value.supersedesDraftId === "string") &&
    (value.kind === "scale" || value.kind === "continuity") &&
    isDate(value.startDate) &&
    isDate(value.endDate) &&
    (value.administrativeStatus === "draft" ||
      value.administrativeStatus === "in_review" ||
      value.administrativeStatus === "awaiting_approval" ||
      value.administrativeStatus === "archived") &&
    Number.isInteger(value.draftVersion) &&
    Number(value.draftVersion) >= 1 &&
    typeof value.administrativeUpdatedAt === "string" &&
    typeof value.generationStatus === "string" &&
    typeof value.mathematicalStatus === "string" &&
    (value.mode === "certified" || value.mode === "operational_provisional") &&
    typeof value.generatedAt === "string" &&
    typeof value.savedAt === "string" &&
    Number.isInteger(value.lastCertifiedPhase) &&
    Number(value.lastCertifiedPhase) >= 0 &&
    Number(value.lastCertifiedPhase) <= 5 &&
    typeof value.contractVersion === "string" &&
    value.isFictitious === true &&
    typeof value.usesEmptyHistory === "boolean" &&
    Number.isInteger(value.periodCount) &&
    Number(value.periodCount) >= 1 &&
    Number(value.periodCount) <= 3 &&
    Number.isInteger(value.serviceCount) &&
    Number(value.serviceCount) >= 0 &&
    (value.experimentalDecision === null ||
      value.experimentalDecision === "approved" ||
      value.experimentalDecision === "rejected")
  );
}

function isSavedGenerationDetail(
  value: unknown,
): value is SavedGenerationDetail {
  if (
    !isRecord(value) ||
    !isSavedGenerationSummary(value) ||
    !Array.isArray(value.assignments) ||
    !value.assignments.every(isSavedAssignment) ||
    !isRecord(value.generationContext) ||
    !isSavedGenerationPreparation(value.preparation)
  ) {
    return false;
  }
  return value.kind === "scale"
    ? isGenerationJob({
        id: value.sourceJobId,
        status: "completed",
        result: value.result,
      })
    : isGenerationJob({
        id: value.sourceJobId,
        status: "completed",
        historyResult: value.result,
      });
}

function isSavedGenerationPreparation(
  value: unknown,
): value is SavedGenerationDetail["preparation"] {
  return (
    isRecord(value) &&
    typeof value.linkedToCentralRegistry === "boolean" &&
    typeof value.experimental === "boolean" &&
    typeof value.usesEmptyHistory === "boolean" &&
    typeof value.provisional === "boolean" &&
    (value.participantOrigin === "central_registry" ||
      value.participantOrigin === "synthetic" ||
      value.participantOrigin === "mixed" ||
      value.participantOrigin === "none") &&
    Number.isInteger(value.centralRegistryParticipantCount) &&
    Number(value.centralRegistryParticipantCount) >= 0 &&
    Number.isInteger(value.syntheticParticipantCount) &&
    Number(value.syntheticParticipantCount) >= 0 &&
    Number.isInteger(value.periodConflictCount) &&
    Number.isInteger(value.restConflictCount) &&
    typeof value.snapshotIntegrity === "boolean" &&
    typeof value.historyMayBeStale === "boolean" &&
    typeof value.personnelMayHaveChanged === "boolean" &&
    typeof value.experimentalApprovalReady === "boolean" &&
    Array.isArray(value.experimentalApprovalBlockers) &&
    value.experimentalApprovalBlockers.every(
      (blocker) => typeof blocker === "string",
    ) &&
    value.publicationEnabled === false
  );
}

function isSavedGenerationEvent(
  value: unknown,
): value is SavedGenerationEvent {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.draftId === "string" &&
    (value.eventType === "status_transition" ||
      value.eventType === "experimental_decision") &&
    (value.eventType === "status_transition"
      ? isAdministrativeStatus(value.previousStatus) &&
        isAdministrativeStatus(value.newStatus) &&
        value.decision === null
      : value.previousStatus === null &&
        value.newStatus === null &&
        (value.decision === "approved" || value.decision === "rejected") &&
        isRecord(value.readinessSnapshot)) &&
    Number.isInteger(value.expectedVersion) &&
    Number.isInteger(value.resultingVersion) &&
    typeof value.idempotencyKey === "string" &&
    (value.observation === null || typeof value.observation === "string") &&
    (value.actorKind === "development_local" ||
      value.actorKind === "authenticated") &&
    (value.actorId === null || typeof value.actorId === "string") &&
    (value.actorLabel === null || typeof value.actorLabel === "string") &&
    typeof value.occurredAt === "string"
  );
}

function isAdministrativeStatus(value: unknown) {
  return (
    value === "draft" ||
    value === "in_review" ||
    value === "awaiting_approval" ||
    value === "archived"
  );
}

function administrativeStatusLabel(
  status: SavedGenerationSummary["administrativeStatus"],
) {
  switch (status) {
    case "draft":
      return "Rascunho";
    case "in_review":
      return "Em revisão";
    case "awaiting_approval":
      return "Aguardando aprovação";
    case "archived":
      return "Arquivado";
  }
}

function isSavedAssignment(value: unknown): value is SavedGenerationAssignment {
  return (
    isRecord(value) &&
    Number.isInteger(value.periodIndex) &&
    Number(value.periodIndex) >= 1 &&
    Number(value.periodIndex) <= 3 &&
    isDate(value.date) &&
    (value.role === "auxiliary" || value.role === "driver") &&
    (value.participantSource === "personnel" ||
      value.participantSource === "synthetic") &&
    (value.personnelId === null || typeof value.personnelId === "string") &&
    typeof value.participantRef === "string" &&
    typeof value.nameSnapshot === "string" &&
    (value.rankSnapshot === null || typeof value.rankSnapshot === "string") &&
    (value.categorySnapshot === null ||
      value.categorySnapshot === "officer" ||
      value.categorySnapshot === "enlisted")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T12:00:00.000Z`));
}

function formatTimestamp(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

function readError(value: unknown) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : "A solicitação não foi concluída.";
}
