import assert from "node:assert/strict";
import test from "node:test";
import { createInitialAlterationsData } from "@/components/alterations-data-form";
import { createInitialFuelingData } from "@/components/fueling-data-form";
import { createInitialGeneralData } from "@/components/general-data-form";
import { createInitialVehicleData } from "@/components/vehicle-data-form";
import type { PassageFinalizationValidationInput } from "@/lib/passage/finalization-validation";
import { getPassageFinalizationWarnings } from "@/lib/passage/finalization-validation";
import { parseNonNegativeDecimal } from "@/lib/passage/validation";

const auxiliaryId = "11111111-1111-4111-8111-111111111111";
const driverId = "22222222-2222-4222-8222-222222222222";
const fuelingResponsibleId = "33333333-3333-4333-8333-333333333333";

function makeValidPassage(): PassageFinalizationValidationInput {
  const generalData = createInitialGeneralData();
  Object.assign(generalData, {
    startDate: "2026-12-10",
    startTime: "08:00",
    endDate: "2026-12-11",
    endTime: "08:00",
    officerName: "Oficial externo fictício",
    officerSource: "external",
    auxiliaryName: "FICTÍCIO AUXILIAR",
    auxiliaryId,
    auxiliaryFullName: "Militar fictício auxiliar",
    auxiliaryRank: "Cabo",
    auxiliaryCategory: "enlisted",
    driverName: "FICTÍCIO CONDUTOR",
    driverId,
    driverFullName: "Militar fictício condutor",
    driverRank: "Cabo",
    driverCategory: "enlisted",
  });

  const vehicleData = createInitialVehicleData();
  vehicleData["APS-112"] = {
    status: "Operacional",
    initialOdometer: "1000",
    finalOdometer: "1012",
    tankLevel: "CHEIO",
    notes: "",
  };
  vehicleData["AR-99"] = {
    status: "Baixada",
    initialOdometer: "",
    finalOdometer: "",
    tankLevel: "",
    notes: "Aguardando reparo fictício.",
  };

  const fuelings = createInitialFuelingData();
  fuelings.entries = [
    {
      id: 1,
      vehicleId: "APS-112",
      date: "2026-12-10",
      time: "09:30",
      responsible: "FICTÍCIO ABASTECIMENTO",
      responsibleId: fuelingResponsibleId,
      responsibleFullName: "Militar fictício responsável",
      responsibleRank: "Cabo",
      responsibleCategory: "enlisted",
      odometer: 1005,
      liters: 2.5,
      amount: 15.75,
      balance: 0,
      receiptName: "",
    },
  ];

  const alterations = createInitialAlterationsData();
  alterations.occurrences = [
    {
      id: 1,
      isNoChange: false,
      category: "Viaturas",
      date: "2026-12-10",
      time: "10:00",
      description: "Ocorrência fictícia.",
    },
  ];

  return {
    generalData,
    vehicleData,
    fuelings: fuelings.entries,
    currentFueling: fuelings.current,
    occurrences: alterations.occurrences,
    currentOccurrence: alterations.current,
  };
}

test("aceita passagem completa sem pendências", () => {
  assert.deepEqual(getPassageFinalizationWarnings(makeValidPassage()), []);
});

test("exige nomes de Auxiliar e Condutor mesmo quando os UUIDs existem", () => {
  for (const field of ["auxiliaryName", "driverName"] as const) {
    const passage = makeValidPassage();
    assert.ok(passage.generalData);
    passage.generalData[field] = "   ";

    assert.ok(
      getPassageFinalizationWarnings(passage).some((warning) =>
        warning.includes("Informe os nomes do Auxiliar e do Condutor"),
      ),
      field,
    );
  }
});

test("parser decimal aceita vírgula ou ponto até a precisão informada", () => {
  assert.equal(parseNonNegativeDecimal("2,555", 3), 2.555);
  assert.equal(parseNonNegativeDecimal("15.75", 2), 15.75);
  assert.equal(parseNonNegativeDecimal("2.5555", 3), null);
  assert.equal(parseNonNegativeDecimal("15,751", 2), null);
});

test("bloqueia precisão acima das colunas e aceita seus limites", () => {
  const invalidCases = [
    ["liters", 2.5555, "volume do abastecimento"],
    ["amount", 15.751, "valor do abastecimento"],
    ["balance", 0.001, "saldo do abastecimento"],
  ] as const;

  for (const [field, value, expectedWarning] of invalidCases) {
    const passage = makeValidPassage();
    passage.fuelings[0][field] = value;

    assert.ok(
      getPassageFinalizationWarnings(passage).some((warning) =>
        warning.includes(expectedWarning),
      ),
      field,
    );
  }

  const passage = makeValidPassage();
  passage.fuelings[0].liters = 2.555;
  passage.fuelings[0].amount = 15.79;
  passage.fuelings[0].balance = 0.99;
  assert.deepEqual(getPassageFinalizationWarnings(passage), []);
});

test("bloqueia viatura operacional com tanque fora das opções permitidas", () => {
  const passage = makeValidPassage();
  passage.vehicleData["APS-112"].tankLevel = "Meio tanque";

  assert.ok(
    getPassageFinalizationWarnings(passage).some((warning) =>
      warning.includes("nível válido do tanque"),
    ),
  );
});

test("bloqueia abastecimento parcialmente preenchido que ainda não foi adicionado", () => {
  const passage = makeValidPassage();
  passage.currentFueling.vehicleId = "APS-112";

  assert.ok(
    getPassageFinalizationWarnings(passage).some((warning) =>
      warning.includes("abastecimento que ainda está em preenchimento"),
    ),
  );
});

test("ignora data pré-preenchida e nome de comprovante sem arquivo persistido", () => {
  const passage = makeValidPassage();
  passage.currentFueling.receiptName = "comprovante-ficticio.jpg";

  assert.deepEqual(getPassageFinalizationWarnings(passage), []);
});

test("bloqueia ocorrência parcialmente preenchida que ainda não foi adicionada", () => {
  const passage = makeValidPassage();
  passage.currentOccurrence.category = "Patrimônio";

  assert.ok(
    getPassageFinalizationWarnings(passage).some((warning) =>
      warning.includes("ocorrência que ainda está em preenchimento"),
    ),
  );
});

test("bloqueia abastecimento fora do período do serviço", () => {
  const passage = makeValidPassage();
  passage.fuelings[0].date = "2026-12-12";

  assert.ok(
    getPassageFinalizationWarnings(passage).some((warning) =>
      warning.includes("fora do período do serviço"),
    ),
  );
});
