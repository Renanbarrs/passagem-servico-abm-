"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { authClient } from "@/lib/auth-client";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";
import type { ServicePassageDraftSummary } from "@/lib/passage/draft-types";
import {
  filterPassageDrafts,
  hasValidPassageDraftHistoryRange,
} from "@/lib/passage/history";

export default function PassageHistory() {
  const { data: session } = authClient.useSession();
  const canReadAllDrafts = hasPortalPermission(
    session?.user.role,
    portalPermissions.servicePassage.readAll,
  );
  const [drafts, setDrafts] = useState<ServicePassageDraftSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [startDateFrom, setStartDateFrom] = useState("");
  const [startDateTo, setStartDateTo] = useState("");
  const validDateRange = hasValidPassageDraftHistoryRange(
    startDateFrom,
    startDateTo,
  );
  const filteredDrafts = useMemo(
    () =>
      filterPassageDrafts(drafts, {
        query,
        startDateFrom,
        startDateTo,
      }),
    [drafts, query, startDateFrom, startDateTo],
  );

  const refreshDrafts = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      setDrafts(await fetchPassageDraftSummaries());
    } catch (cause) {
      setLoadError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível consultar os rascunhos salvos.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadInitialDrafts = async () => {
      try {
        const loadedDrafts = await fetchPassageDraftSummaries();
        if (!active) return;
        setDrafts(loadedDrafts);
        setLoadError("");
      } catch (cause) {
        if (active) {
          setLoadError(
            cause instanceof Error
              ? cause.message
              : "Não foi possível consultar os rascunhos salvos.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadInitialDrafts();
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
            Histórico de rascunhos
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Consulte e continue o preenchimento de passagens salvas.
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
        Esta tela mostra somente rascunhos locais no PostgreSQL. Ela não é um
        histórico oficial de passagens finalizadas. A lista consulta até 100
        rascunhos recentes permitidos para sua conta.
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
              ? `${filteredDrafts.length} rascunho${filteredDrafts.length === 1 ? "" : "s"} encontrado${filteredDrafts.length === 1 ? "" : "s"}.`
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
              onClick={() => void refreshDrafts()}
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
            onClick={() => void refreshDrafts()}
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
          Carregando rascunhos...
        </p>
      ) : loadError ? null : drafts.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center">
          <h2 className="font-semibold text-slate-900">
            Nenhum rascunho salvo
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Quando uma passagem for salva, ela aparecerá nesta lista.
          </p>
          <Link
            className="mt-4 inline-flex min-h-10 items-center rounded-xl bg-[#18345d] px-4 text-sm font-semibold text-white hover:bg-[#244778] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0]"
            href="/nova-passagem"
          >
            Criar passagem
          </Link>
        </section>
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
                    <h2 className="font-semibold text-[#17233a]">
                      {formatServicePeriod(draft.startDate, draft.endDate)}
                    </h2>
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
                  aria-label={`Reabrir rascunho do serviço ${formatServicePeriod(draft.startDate, draft.endDate)}`}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#18345d] px-4 py-2 text-sm font-semibold text-[#18345d] hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#356cf0]"
                  href={`/nova-passagem?draftId=${encodeURIComponent(draft.id)}`}
                >
                  Reabrir rascunho
                </Link>
              </article>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

async function fetchPassageDraftSummaries() {
  const response = await fetch("/api/service-passages/drafts", {
    cache: "no-store",
  });
  const payload: unknown = await response.json();
  if (!response.ok) throw new Error(readError(payload));
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.data) ||
    !payload.data.every(isServicePassageDraftSummary)
  ) {
    throw new Error("A resposta do histórico não corresponde ao formato esperado.");
  }
  return payload.data;
}

function isServicePassageDraftSummary(
  value: unknown,
): value is ServicePassageDraftSummary {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.status === "draft" &&
    typeof value.draftVersion === "number" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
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
  return "Não foi possível consultar os rascunhos salvos.";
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
