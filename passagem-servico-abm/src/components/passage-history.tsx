"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { authClient } from "@/lib/auth-client";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";
import type {
  FinalizedServicePassageSummary,
  ServicePassageDraftSummary,
} from "@/lib/passage/draft-types";
import {
  filterPassageHistoryEntries,
  hasValidPassageHistoryRange,
} from "@/lib/passage/history";

export default function PassageHistory() {
  const { data: session } = authClient.useSession();
  const canReadAllDrafts = hasPortalPermission(
    session?.user.role,
    portalPermissions.servicePassage.readAll,
  );
  const [drafts, setDrafts] = useState<ServicePassageDraftSummary[]>([]);
  const [finalizedPassages, setFinalizedPassages] = useState<
    FinalizedServicePassageSummary[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [startDateFrom, setStartDateFrom] = useState("");
  const [startDateTo, setStartDateTo] = useState("");
  const validDateRange = hasValidPassageHistoryRange(startDateFrom, startDateTo);
  const filteredDrafts = useMemo(
    () => filterPassageHistoryEntries(drafts, { query, startDateFrom, startDateTo }),
    [drafts, query, startDateFrom, startDateTo],
  );
  const filteredFinalizedPassages = useMemo(
    () =>
      filterPassageHistoryEntries(finalizedPassages, {
        query,
        startDateFrom,
        startDateTo,
      }),
    [finalizedPassages, query, startDateFrom, startDateTo],
  );

  const refreshHistory = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const history = await fetchPassageHistory();
      setDrafts(history.drafts);
      setFinalizedPassages(history.finalized);
    } catch (cause) {
      setLoadError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível consultar o histórico local.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadInitialHistory = async () => {
      try {
        const history = await fetchPassageHistory();
        if (!active) return;
        setDrafts(history.drafts);
        setFinalizedPassages(history.finalized);
        setLoadError("");
      } catch (cause) {
        if (active) {
          setLoadError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível consultar o histórico local.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadInitialHistory();
    return () => {
      active = false;
    };
  }, []);

  function clearFilters() {
    setQuery("");
    setStartDateFrom("");
    setStartDateTo("");
  }

  return (
    <main aria-labelledby="passage-history-title" className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#356cf0]">
            Passagem de Serviço
          </p>
          <h1
            className="mt-1 text-2xl font-bold tracking-tight text-[#17233a] sm:text-3xl"
            id="passage-history-title"
          >
            Histórico local de passagens
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Consulte rascunhos e registros finalizados no ambiente local.
          </p>
        </div>
        <Link
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#18345d] px-4 py-2 text-sm font-semibold text-white hover:bg-[#244778] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0]"
          href="/nova-passagem"
        >
          Nova passagem
        </Link>
      </header>

      <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950 sm:text-sm">
        Esta tela mostra rascunhos e registros finalizados somente no
        PostgreSQL local; não é um histórico oficial. Passagens finalizadas
        ficam em modo somente leitura. Rascunhos próprios são editáveis;
        rascunhos de outras contas ficam em consulta, salvo para Administrador.
        A consulta exibe até 100 registros recentes de cada tipo.
      </p>

      <section
        aria-label="Filtros do histórico"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
      >
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.5fr)_repeat(2,minmax(0,1fr))]">
          <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
            Buscar por data, responsável, identificador ou versão (ex.: v2)
            <input
              autoComplete="off"
              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-normal text-slate-900 outline-none focus:border-[#356cf0] focus:ring-2 focus:ring-blue-100"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ex.: 10/12/2026, nome ou v2"
              type="search"
              value={query}
            />
          </label>
          <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
            Início do serviço a partir de
            <input
              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-normal text-slate-900 outline-none focus:border-[#356cf0] focus:ring-2 focus:ring-blue-100"
              onChange={(event) => setStartDateFrom(event.target.value)}
              type="date"
              value={startDateFrom}
            />
          </label>
          <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
            Início do serviço até
            <input
              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-normal text-slate-900 outline-none focus:border-[#356cf0] focus:ring-2 focus:ring-blue-100"
              onChange={(event) => setStartDateTo(event.target.value)}
              type="date"
              value={startDateTo}
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="text-xs text-slate-500">
            {validDateRange
              ? `Resultados: ${filteredDrafts.length} rascunhos e ${filteredFinalizedPassages.length} passagens finalizadas.`
              : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="min-h-10 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0]"
              onClick={clearFilters}
              type="button"
            >
              Limpar filtros
            </button>
            <button
              className="min-h-10 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0] disabled:cursor-wait disabled:opacity-60"
              disabled={loading}
              onClick={() => void refreshHistory()}
              type="button"
            >
              {loading ? "Atualizando..." : "Atualizar lista"}
            </button>
          </div>
        </div>
      </section>

      {!validDateRange ? (
        <p
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          role="alert"
        >
          A data inicial do filtro não pode ser posterior à data final.
        </p>
      ) : null}

      {loadError ? (
        <div
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          role="alert"
        >
          <p>{loadError}</p>
          <button
            className="mt-2 min-h-10 rounded-lg border border-red-300 px-3 text-xs font-semibold hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            onClick={() => void refreshHistory()}
            type="button"
          >
            Tentar novamente
          </button>
        </div>
      ) : null}

      {loading ? (
        <p
          className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600"
          role="status"
        >
          Carregando histórico local...
        </p>
      ) : null}

      {!loading && !loadError ? (
        <div className="space-y-5">
          <section aria-labelledby="draft-list-title" className="space-y-3">
            <h2
              className="text-lg font-bold text-[#17233a]"
              id="draft-list-title"
            >
              Rascunhos
            </h2>
            {drafts.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
                Nenhum rascunho salvo.
              </p>
            ) : filteredDrafts.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
                Nenhum rascunho corresponde aos filtros informados.
              </p>
            ) : (
              <ul aria-label="Rascunhos salvos" className="space-y-3">
                {filteredDrafts.map((draft) => (
                  <li
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
                    key={draft.id}
                  >
                    <article className="flex flex-wrap items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-[#17233a]">
                            {formatServicePeriod(draft.startDate, draft.endDate)}
                          </h3>
                          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-900">
                            Rascunho · versão {draft.draftVersion}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          Atualizado em {formatDateTime(draft.updatedAt)}
                        </p>
                        {canReadAllDrafts ? (
                          <p className="mt-1 break-words text-xs text-slate-600">
                            Responsável: {draft.ownerLabel ?? "Não informado"}
                          </p>
                        ) : null}
                      </div>
                      <Link
                        aria-label={`${draft.canEdit ? "Reabrir" : "Consultar"} rascunho do serviço ${formatServicePeriod(draft.startDate, draft.endDate)}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#18345d] px-4 py-2 text-sm font-semibold text-[#18345d] hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0]"
                        href={`/nova-passagem?draftId=${encodeURIComponent(draft.id)}`}
                      >
                        {draft.canEdit ? "Reabrir rascunho" : "Consultar rascunho"}
                      </Link>
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="finalized-list-title"
            className="space-y-3"
          >
            <h2
              className="text-lg font-bold text-[#17233a]"
              id="finalized-list-title"
            >
              Passagens finalizadas localmente
            </h2>
            {finalizedPassages.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
                Nenhuma passagem finalizada localmente.
              </p>
            ) : filteredFinalizedPassages.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
                Nenhuma passagem finalizada corresponde aos filtros informados.
              </p>
            ) : (
              <ul
                aria-label="Passagens finalizadas localmente"
                className="space-y-3"
              >
                {filteredFinalizedPassages.map((passage) => (
                  <li
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
                    key={passage.id}
                  >
                    <article className="flex flex-wrap items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-[#17233a]">
                            {formatServicePeriod(
                              passage.startDate,
                              passage.endDate,
                            )}
                          </h3>
                          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-semibold text-emerald-900">
                            Finalizada · somente leitura
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          Finalizada em {formatDateTime(passage.finalizedAt)}
                        </p>
                        <p className="mt-1 break-all font-mono text-xs text-slate-600">
                          Registro local: {passage.servicePassageId}
                        </p>
                        {canReadAllDrafts ? (
                          <p className="mt-1 break-words text-xs text-slate-600">
                            Responsável: {passage.ownerLabel ?? "Não informado"}
                          </p>
                        ) : null}
                      </div>
                      <Link
                        aria-label={`Consultar passagem finalizada do serviço ${formatServicePeriod(passage.startDate, passage.endDate)}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#18345d] px-4 py-2 text-sm font-semibold text-[#18345d] hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0]"
                        href={`/nova-passagem?draftId=${encodeURIComponent(passage.id)}`}
                      >
                        Consultar passagem
                      </Link>
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </main>
  );
}

async function fetchPassageHistory() {
  const response = await fetch("/api/service-passages/history", {
    cache: "no-store",
  });
  const payload: unknown = await response.json();
  if (!response.ok) throw new Error(readError(payload));
  if (!isRecord(payload) || !isRecord(payload.data)) {
    throw new Error(
      "A resposta do histórico local não corresponde ao formato esperado.",
    );
  }
  const drafts = payload.data.drafts;
  const finalized = payload.data.finalized;
  if (
    !Array.isArray(drafts) ||
    !drafts.every(isServicePassageDraftSummary) ||
    !Array.isArray(finalized) ||
    !finalized.every(isFinalizedServicePassageSummary)
  ) {
    throw new Error(
      "A resposta do histórico local não corresponde ao formato esperado.",
    );
  }
  return { drafts, finalized };
}

function isServicePassageDraftSummary(
  value: unknown,
): value is ServicePassageDraftSummary {
  return (
    hasSummaryFields(value) &&
    value.status === "draft" &&
    value.finalizedAt === null &&
    value.servicePassageId === null
  );
}

function isFinalizedServicePassageSummary(
  value: unknown,
): value is FinalizedServicePassageSummary {
  return (
    hasSummaryFields(value) &&
    value.status === "finalized" &&
    typeof value.finalizedAt === "string" &&
    typeof value.servicePassageId === "string"
  );
}

function hasSummaryFields(
  value: unknown,
): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.canEdit === "boolean" &&
    typeof value.draftVersion === "number" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (typeof value.finalizedAt === "string" || value.finalizedAt === null) &&
    (typeof value.servicePassageId === "string" ||
      value.servicePassageId === null) &&
    (typeof value.startDate === "string" || value.startDate === null) &&
    (typeof value.endDate === "string" || value.endDate === null) &&
    (typeof value.ownerLabel === "string" || value.ownerLabel === null)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readError(payload: unknown) {
  if (isRecord(payload) && typeof payload.error === "string") {
    return payload.error;
  }
  return "Não foi possível consultar o histórico local.";
}

function formatServicePeriod(startDate: string | null, endDate: string | null) {
  if (!startDate && !endDate) return "Período não informado";
  if (!startDate) {
    return endDate
      ? `Término em ${formatServiceDate(endDate)}`
      : "Período não informado";
  }
  if (!endDate || startDate === endDate) return formatServiceDate(startDate);
  return `${formatServiceDate(startDate)} a ${formatServiceDate(endDate)}`;
}

function formatServiceDate(value: string) {
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "data indisponível";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}
