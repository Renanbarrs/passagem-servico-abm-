import assert from "node:assert/strict";
import test from "node:test";
import type { ServicePassageDraftSummary } from "@/lib/passage/draft-types";
import {
  filterPassageHistoryEntries,
  hasValidPassageHistoryRange,
} from "@/lib/passage/history";

const drafts: ServicePassageDraftSummary[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    status: "draft",
    canEdit: true,
    draftVersion: 42,
    createdAt: "2026-12-10T12:00:00.000Z",
    updatedAt: "2026-12-10T13:00:00.000Z",
    finalizedAt: null,
    servicePassageId: null,
    startDate: "2026-12-10",
    endDate: "2026-12-11",
    ownerLabel: "FICTÍCIO Administrador Local (admin@local.test)",
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    status: "draft",
    canEdit: true,
    draftVersion: 1,
    createdAt: "2026-12-08T12:00:00.000Z",
    updatedAt: "2026-12-08T13:00:00.000Z",
    finalizedAt: null,
    servicePassageId: null,
    startDate: null,
    endDate: null,
    ownerLabel: null,
  },
];

test("busca por texto ignora acentos e encontra data brasileira, responsável, ID e versão", () => {
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "administrador ficticio",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "10/12/2026",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "42",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "v42",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
  const versionTwoDrafts: ServicePassageDraftSummary[] = [
    { ...drafts[0], draftVersion: 2 },
    { ...drafts[1], startDate: "2026-12-08" },
  ];
  assert.deepEqual(
    filterPassageHistoryEntries(versionTwoDrafts, {
      query: "versão 2",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "versão 42",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "11111111-1111-4111-8111-111111111111",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
});

test("filtra pela data inicial do serviço e inclui limites", () => {
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "",
      startDateFrom: "2026-12-10",
      startDateTo: "2026-12-10",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
});

test("mantém os termos da busca no mesmo campo para evitar falsos positivos", () => {
  const ownerDrafts: ServicePassageDraftSummary[] = [
    {
      ...drafts[0],
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      ownerLabel: "FICTÍCIO Usuário A",
    },
    {
      ...drafts[1],
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ownerLabel: "FICTÍCIO Usuário B",
    },
  ];

  assert.deepEqual(
    filterPassageHistoryEntries(ownerDrafts, {
      query: "FICTÍCIO Usuário B",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [ownerDrafts[1].id],
  );
});

test("busca número de versão sem confundi-lo com dígitos de datas ou UUIDs", () => {
  const versionTwoDrafts: ServicePassageDraftSummary[] = [
    { ...drafts[0], draftVersion: 2 },
    { ...drafts[1], startDate: "2026-12-08" },
  ];

  assert.deepEqual(
    filterPassageHistoryEntries(versionTwoDrafts, {
      query: "2",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    [drafts[0].id],
  );
});

test("rejeita intervalo invertido e mantém rascunhos sem data quando não há filtro", () => {
  assert.equal(
    hasValidPassageHistoryRange("2026-12-11", "2026-12-10"),
    false,
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "",
      startDateFrom: "2026-12-11",
      startDateTo: "2026-12-10",
    }),
    [],
  );
  assert.deepEqual(
    filterPassageHistoryEntries(drafts, {
      query: "",
      startDateFrom: "",
      startDateTo: "",
    }).map(({ id }) => id),
    drafts.map(({ id }) => id),
  );
});

test("filtra registros finalizados por data, situação e identificador local", () => {
  const finalized: ServicePassageDraftSummary = {
    ...drafts[0],
    id: "44444444-4444-4444-8444-444444444444",
    status: "finalized",
    canEdit: false,
    draftVersion: 2,
    finalizedAt: "2026-12-10T12:15:00.000Z",
    servicePassageId: "55555555-5555-4555-8555-555555555555",
    startDate: "2026-12-08",
  };

  for (const query of [
    "10/12/2026",
    "finalizada",
    "55555555-5555-4555",
  ]) {
    assert.deepEqual(
      filterPassageHistoryEntries([finalized], {
        query,
        startDateFrom: "",
        startDateTo: "",
      }).map(({ id }) => id),
      [finalized.id],
      query,
    );
  }
});
