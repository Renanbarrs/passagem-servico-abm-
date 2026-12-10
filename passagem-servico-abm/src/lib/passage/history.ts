import type { ServicePassageDraftSummary } from "@/lib/passage/draft-types";

export type PassageDraftHistoryFilters = {
  query: string;
  startDateFrom: string;
  startDateTo: string;
};

export function hasValidPassageDraftHistoryRange(
  startDateFrom: string,
  startDateTo: string,
) {
  return !startDateFrom || !startDateTo || startDateFrom <= startDateTo;
}

export function filterPassageDrafts(
  drafts: ServicePassageDraftSummary[],
  filters: PassageDraftHistoryFilters,
) {
  if (!hasValidPassageDraftHistoryRange(filters.startDateFrom, filters.startDateTo)) {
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
      draft.status,
      String(draft.draftVersion),
      draft.ownerLabel ?? "",
      draft.startDate ?? "",
      draft.endDate ?? "",
      formatDateForSearch(draft.startDate),
      formatDateForSearch(draft.endDate),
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
