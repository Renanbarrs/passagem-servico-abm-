import type { ServicePassageDraftSummary } from "@/lib/passage/draft-types";

export type PassageHistoryFilters = {
  query: string;
  startDateFrom: string;
  startDateTo: string;
};

export function hasValidPassageHistoryRange(
  startDateFrom: string,
  startDateTo: string,
) {
  return !startDateFrom || !startDateTo || startDateFrom <= startDateTo;
}

export function filterPassageHistoryEntries<
  T extends ServicePassageDraftSummary,
>(
  drafts: T[],
  filters: PassageHistoryFilters,
): T[] {
  if (!hasValidPassageHistoryRange(filters.startDateFrom, filters.startDateTo)) {
    return [];
  }

  const normalizedQuery = normalizeSearch(filters.query);
  const explicitVersion = normalizedQuery.match(/^(?:v|versao)(?:\s+|:)?(\d+)$/);
  const queryTerms = explicitVersion
    ? []
    : normalizedQuery.split(/\s+/).filter(Boolean);
  return drafts.filter((draft) => {
    if (
      filters.startDateFrom &&
      (!draft.startDate || draft.startDate < filters.startDateFrom)
    ) {
      return false;
    }
    if (
      filters.startDateTo &&
      (!draft.startDate || draft.startDate > filters.startDateTo)
    ) {
      return false;
    }
    if (explicitVersion) {
      return draft.draftVersion === Number(explicitVersion[1]);
    }
    if (queryTerms.length === 0) return true;

    const searchableFields = [
      draft.id,
      draft.servicePassageId ?? "",
      draft.status === "finalized"
        ? "finalizada finalizado finalized"
        : "rascunho draft",
      String(draft.draftVersion),
      draft.ownerLabel ?? "",
      draft.startDate ?? "",
      draft.endDate ?? "",
      draft.finalizedAt?.slice(0, 10) ?? "",
      formatDateForSearch(draft.startDate),
      formatDateForSearch(draft.endDate),
      formatDateForSearch(draft.finalizedAt?.slice(0, 10) ?? null),
    ].map(normalizeSearch);
    return searchableFields.some((field) => {
      if (normalizedQuery.length > 1 && field.includes(normalizedQuery)) {
        return true;
      }

      const fieldTokens = field.split(/[^a-z0-9]+/).filter(Boolean);
      return queryTerms.every((term) =>
        fieldTokens.some((token) =>
          /^\d+$/.test(term) ? token === term : token.startsWith(term),
        ),
      );
    });
  });
}

function formatDateForSearch(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}
