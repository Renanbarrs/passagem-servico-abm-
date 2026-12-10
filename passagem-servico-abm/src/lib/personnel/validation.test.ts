import assert from "node:assert/strict";
import test from "node:test";
import {
  InputValidationError,
  isUuid,
  isValidIsoDate,
  parsePersonnelInput,
  parseUnavailabilityInput,
} from "@/lib/personnel/validation";

const validPersonnel = {
  fullName: "Militar Fictício Alfa",
  warName: "FICTÍCIO ALFA",
  rank: "Cabo",
  functionalId: "ABM-TEST-001",
  entryDate: "2025-01-01",
  active: true,
  eligibility: {
    canAuxiliary: true,
    canDriver: true,
  },
};

test("normaliza cadastro e mantém identificador funcional opcional", () => {
  const parsed = parsePersonnelInput({
    ...validPersonnel,
    fullName: "  Militar Fictício Alfa  ",
    functionalId: "  ",
  });
  assert.equal(parsed.fullName, "Militar Fictício Alfa");
  assert.equal(parsed.functionalId, null);
});

test("Condutor exige habilitação simultânea para Auxiliar", () => {
  assert.throws(
    () =>
      parsePersonnelInput({
        ...validPersonnel,
        eligibility: {
          ...validPersonnel.eligibility,
          canAuxiliary: false,
          canDriver: true,
        },
      }),
    (error: unknown) =>
      error instanceof InputValidationError &&
      error.message.includes("Condutor também"),
  );
});

test("rejeita data de ingresso impossível", () => {
  assert.throws(() =>
    parsePersonnelInput({
      ...validPersonnel,
      entryDate: "2025-02-29",
    }),
  );
});

test("aceita postos e graduações predefinidos e rejeita opções desconhecidas", () => {
  for (const rank of ["Soldado", "Sub Tenente", "2º Tenente", "Coronel"]) {
    assert.equal(parsePersonnelInput({ ...validPersonnel, rank }).rank, rank);
  }
  assert.throws(() => parsePersonnelInput({ ...validPersonnel, rank: "CB" }));
});

test("rejeita fim de férias anterior ao início e referência sem UUID", () => {
  assert.throws(() =>
    parseUnavailabilityInput({
      personnelId: "c2a85d5f-bb4e-4ab8-b301-c8393a3f6848",
      kind: "vacation",
      startDate: "2026-01-10",
      endDate: "2026-01-09",
    }),
  );
  assert.throws(() =>
    parseUnavailabilityInput({
      personnelId: "not-an-id",
      kind: "vacation",
      startDate: "2026-01-01",
      endDate: "2026-01-10",
    }),
  );
});

test("valida datas ISO e UUID estável", () => {
  assert.equal(isValidIsoDate("2024-02-29"), true);
  assert.equal(isValidIsoDate("2025-02-29"), false);
  assert.equal(isUuid("c2a85d5f-bb4e-4ab8-b301-c8393a3f6848"), true);
  assert.equal(isUuid("personnel-01"), false);
});
