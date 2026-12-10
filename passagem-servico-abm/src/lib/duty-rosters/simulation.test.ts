import assert from "node:assert/strict";
import test from "node:test";
import {
  createSimulationCandidates,
  isUsableSimulationResult,
  validateSimulationDays,
} from "@/lib/duty-rosters/simulation";
import { normalizeWorkerResult } from "@/lib/duty-rosters/simulation-result";
import type { ScaleEligibilityRecord } from "@/lib/personnel/types";

const startDate = "2026-03-01";
const endDate = "2026-03-10";

function record(
  id: string,
  warName: string,
  canAuxiliary: boolean,
  canDriver: boolean,
  validUntil: string | null = null,
  unavailabilities: ScaleEligibilityRecord["unavailabilities"] = [],
): ScaleEligibilityRecord {
  return {
    id,
    fullName: `${warName} TESTE`,
    warName,
    rank: "Soldado",
    category: "enlisted",
    active: true,
    entryDate: startDate,
    eligibilities: [
      {
        canAuxiliary,
        canDriver,
        validFrom: startDate,
        validUntil,
      },
    ],
    unavailabilities,
  };
}

function daysFor(
  auxiliaryIds: string[],
  driverIds: string[],
  auxiliarySchedule: (day: number) => string,
  driverSchedule: (day: number) => string,
) {
  return Array.from({ length: 10 }, (_, index) => {
    const date = new Date(
      new Date(`${startDate}T00:00:00.000Z`).getTime() +
        index * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const auxiliaryId = auxiliarySchedule(index);
    const driverId = driverSchedule(index);
    return {
      date,
      auxiliary: {
        member_id: auxiliaryId,
        name: auxiliaryIds.includes(auxiliaryId) ? auxiliaryId : "ignorado",
      },
      driver: {
        member_id: driverId,
        name: driverIds.includes(driverId) ? driverId : "ignorado",
      },
    };
  });
}

test("simulation candidates require a fictitious name and full-period eligibility", () => {
  const candidates = createSimulationCandidates(
    [
      record("a1", "FICTÍCIO AUXILIAR", true, false),
      record("d1", "FICTÍCIO CONDUTOR", true, true),
      record("x1", "NOME SEM MARCADOR", true, true),
      record("x2", "FICTÍCIO HABILITAÇÃO CURTA", true, false, "2026-03-09"),
    ],
    startDate,
    endDate,
  );

  assert.deepEqual(
    candidates.map(({ id }) => id),
    ["a1", "d1"],
  );
});

test("simulation candidates combine adjacent eligibility intervals without filling gaps", () => {
  const adjacentEligibility = record(
    "adjacent",
    "FICTÍCIO HABILITAÇÃO CONTÍNUA",
    true,
    false,
  );
  adjacentEligibility.eligibilities = [
    {
      canAuxiliary: true,
      canDriver: false,
      validFrom: startDate,
      validUntil: "2026-03-05",
    },
    {
      canAuxiliary: true,
      canDriver: true,
      validFrom: "2026-03-06",
      validUntil: endDate,
    },
  ];

  const eligibilityGap = record(
    "gap",
    "FICTÍCIO COM LACUNA",
    true,
    false,
  );
  eligibilityGap.eligibilities = [
    {
      canAuxiliary: true,
      canDriver: false,
      validFrom: startDate,
      validUntil: "2026-03-04",
    },
    {
      canAuxiliary: true,
      canDriver: true,
      validFrom: "2026-03-06",
      validUntil: endDate,
    },
  ];

  const candidates = createSimulationCandidates(
    [adjacentEligibility, eligibilityGap],
    startDate,
    endDate,
  );

  assert.deepEqual(
    candidates.map(({ id }) => id),
    ["adjacent"],
  );
  assert.equal(candidates[0].canAuxiliary, true);
  assert.equal(candidates[0].canDriver, false);
});

test("any unavailability overlapping the period excludes the member from the motor", () => {
  const candidates = createSimulationCandidates(
    [
      record("available", "FICTÍCIO DISPONÍVEL", true, true),
      record("during", "FICTÍCIO EM AFASTAMENTO", true, true, null, [
        { startDate: "2026-03-05", endDate: "2026-03-05" },
      ]),
      record("before", "FICTÍCIO FÉRIAS ANTERIORES", true, true, null, [
        { startDate: "2026-02-01", endDate: "2026-02-28" },
      ]),
      record("after", "FICTÍCIO FÉRIAS POSTERIORES", true, true, null, [
        { startDate: "2026-03-11", endDate: "2026-03-20" },
      ]),
    ],
    startDate,
    endDate,
  );

  assert.deepEqual(
    candidates.map(({ id }) => id),
    ["available", "before", "after"],
  );
});

test("simulation output validates role eligibility and minimum rest", () => {
  const records = [
    record("a1", "FICTÍCIO AUXILIAR 1", true, false),
    record("a2", "FICTÍCIO AUXILIAR 2", true, false),
    record("a3", "FICTÍCIO AUXILIAR 3", true, false),
    record("a4", "FICTÍCIO AUXILIAR 4", true, false),
    record("d1", "FICTÍCIO CONDUTOR 1", true, true),
    record("d2", "FICTÍCIO CONDUTOR 2", true, true),
    record("d3", "FICTÍCIO CONDUTOR 3", true, true),
    record("d4", "FICTÍCIO CONDUTOR 4", true, true),
  ];
  const candidates = createSimulationCandidates(records, startDate, endDate);
  const rawDays = daysFor(
    ["a1", "a2", "a3", "a4"],
    ["d1", "d2", "d3", "d4"],
    (day) => `a${(day % 4) + 1}`,
    (day) => `d${(day % 4) + 1}`,
  );

  const result = validateSimulationDays(
    rawDays,
    candidates,
    startDate,
    endDate,
  );
  assert.equal(result.days.length, 10);
  assert.equal(result.counts.reduce((sum, item) => sum + item.total, 0), 20);
  assert.throws(
    () =>
      validateSimulationDays(
        daysFor(["a1"], ["d1"], () => "a1", () => "d1"),
        candidates,
        startDate,
        endDate,
      ),
    /descanso mínimo/,
  );
});

test("simulation output rejects a member assigned to both functions on one day", () => {
  const candidates = createSimulationCandidates(
    [record("both", "FICTÍCIO DUPLA HABILITAÇÃO", true, true)],
    startDate,
    endDate,
  );
  const rawDays = daysFor(["both"], ["both"], () => "both", () => "both");

  assert.throws(
    () =>
      validateSimulationDays(rawDays, candidates, startDate, endDate),
    /duas funções ao mesmo militar/,
  );
});

function workerFixture(status = "FULLY_CERTIFIED_NUMERICALLY", engineStatus = "OPTIMAL") {
  const records = Array.from({ length: 8 }, (_, index) =>
    record(`m${index}`, `FICTÍCIO MILITAR ${index}`, true, true),
  );
  return {
    input: {
      startDate,
      endDate,
      mode: "certified" as const,
      candidates: createSimulationCandidates(records, startDate, endDate),
    },
    raw: {
      status,
      poc_status: "NUMERICALLY_CERTIFIED",
      engine_status: engineStatus,
      days: daysFor([], [], (day) => `m${day % 4}`, (day) => `m${4 + day % 4}`),
      solver: { last_certified_phase: 0, phase_statuses: {} },
      diagnostics: ["Diagnóstico preservado para conferência."],
      warnings: [],
      timings_seconds: {},
    },
  };
}

for (const status of [
  "BLOCKED_POC_NOT_CERTIFIED",
  "BLOCKED_CONTRACT_MISMATCH",
  "BLOCKED_INVALID_MOTOR_REQUEST",
  "BLOCKED_ENGINE_VALIDATION",
  "MOTOR_INFEASIBLE_OR_INVALID",
  "NO_VALID_SCALE",
]) {
  test(`não entrega designações nem contagens ao calendário quando ${status}`, () => {
    const { raw, input } = workerFixture(status);
    const result = normalizeWorkerResult(raw, input);
    assert.deepEqual(result.days, []);
    assert.deepEqual(result.counts, []);
    assert.deepEqual(result.diagnostics, raw.diagnostics);
    assert.equal(isUsableSimulationResult(result), false);
    const accepted = normalizeWorkerResult(workerFixture().raw, input);
    assert.equal(isUsableSimulationResult({ ...accepted, status }), false);
  });
}

test("preserva o diagnóstico de bloqueio mesmo quando as designações são inválidas", () => {
  const { raw, input } = workerFixture("BLOCKED_ENGINE_VALIDATION");
  const result = normalizeWorkerResult({ ...raw, days: [{ date: "inválida" }] }, input);
  assert.deepEqual(result.days, []);
  assert.deepEqual(result.diagnostics, raw.diagnostics);
});

for (const [status, engineStatus] of [
  ["FULLY_CERTIFIED_NUMERICALLY", "OPTIMAL"],
  ["PROVISIONAL_VALID_SCALE", "FEASIBLE"],
  ["PROVISIONAL_VALID_SCALE", "UNKNOWN"],
]) {
  test(`mantém as vinte vagas de uma escala utilizável ${engineStatus}`, () => {
    const { raw, input } = workerFixture(status, engineStatus);
    const result = normalizeWorkerResult(raw, input);
    assert.equal(result.days.length, 10);
    assert.equal(result.counts.reduce((total, count) => total + count.total, 0), 20);
    assert.equal(isUsableSimulationResult(result), true);
    assert.throws(() => normalizeWorkerResult({ ...raw, days: [] }, input), /vinte vagas/);
  });
}

test("rejeita status de sucesso incompatível com o motor", () => {
  const { raw, input } = workerFixture("FULLY_CERTIFIED_NUMERICALLY", "FEASIBLE");
  assert.throws(() => normalizeWorkerResult(raw, input), /status consolidado/);
});
