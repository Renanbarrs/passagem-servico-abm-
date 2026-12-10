import type { ScaleEligibilityRecord } from "@/lib/personnel/types";

export type SimulationMode = "certified" | "operational_provisional";

export type SimulationCandidate = {
  id: string;
  name: string;
  rank: string;
  category: ScaleEligibilityRecord["category"];
  entryDate: string;
  canAuxiliary: boolean;
  canDriver: boolean;
  unavailabilities: ScaleEligibilityRecord["unavailabilities"];
};

export type SimulationAssignment = {
  id: string;
  name: string;
  rank: string;
  category: ScaleEligibilityRecord["category"];
};

export type SimulationDay = {
  date: string;
  auxiliary: SimulationAssignment;
  driver: SimulationAssignment;
};

export type SimulationResult = {
  status: string;
  pocStatus: string;
  engineStatus: string;
  mode: SimulationMode;
  period: { startDate: string; endDate: string };
  days: SimulationDay[];
  counts: Array<{
    id: string;
    name: string;
    rank: string;
    category: ScaleEligibilityRecord["category"];
    auxiliary: number;
    driver: number;
    total: number;
  }>;
  lastCertifiedPhase: number;
  phaseStatuses: Record<string, string>;
  diagnostics: string[];
  warnings: string[];
  timingsSeconds: Record<string, number>;
};

export type SimulationCandidateOption = Omit<
  SimulationCandidate,
  "unavailabilities"
>;

export function hasUsableSimulationStatus(
  result: Pick<SimulationResult, "status" | "engineStatus">,
): boolean {
  return (
    (result.status === "FULLY_CERTIFIED_NUMERICALLY" &&
      result.engineStatus === "OPTIMAL") ||
    (result.status === "PROVISIONAL_VALID_SCALE" &&
      (result.engineStatus === "FEASIBLE" || result.engineStatus === "UNKNOWN"))
  );
}

export function isUsableSimulationResult(result: SimulationResult): boolean {
  return hasUsableSimulationStatus(result) && result.days.length === 10;
}

export function getSimulationEndDate(startDate: string): string {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  if (
    !Number.isFinite(start.getTime()) ||
    start.toISOString().slice(0, 10) !== startDate
  ) {
    throw new Error("Informe uma data inicial válida.");
  }
  return new Date(start.getTime() + 9 * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function createSimulationCandidates(
  records: ScaleEligibilityRecord[],
  startDate: string,
  endDate: string,
): SimulationCandidate[] {
  return records.flatMap((record) => {
    if (!record.warName.toUpperCase().startsWith("FICTÍCIO ")) return [];
    if (
      record.unavailabilities.some(
        (item) => item.startDate <= endDate && item.endDate >= startDate,
      )
    ) {
      return [];
    }

    const effectiveStart =
      record.entryDate > startDate ? record.entryDate : startDate;
    const auxiliary = hasContinuousEligibility(
      record.eligibilities,
      "canAuxiliary",
      effectiveStart,
      endDate,
    );
    const driver = hasContinuousEligibility(
      record.eligibilities,
      "canDriver",
      effectiveStart,
      endDate,
    );

    if (!auxiliary && !driver) return [];
    return [
      {
        id: record.id,
        name: record.warName,
        rank: record.rank,
        category: record.category,
        entryDate: record.entryDate,
        canAuxiliary: auxiliary,
        canDriver: driver,
        unavailabilities: record.unavailabilities,
      },
    ];
  });
}

function hasContinuousEligibility(
  eligibilities: ScaleEligibilityRecord["eligibilities"],
  role: "canAuxiliary" | "canDriver",
  startDate: string,
  endDate: string,
) {
  let nextUncoveredDate = startDate;
  const intervals = eligibilities
    .filter((eligibility) => eligibility[role])
    .sort((left, right) => left.validFrom.localeCompare(right.validFrom));

  for (const interval of intervals) {
    if (interval.validUntil && interval.validUntil < nextUncoveredDate) continue;
    if (interval.validFrom > nextUncoveredDate) return false;
    if (!interval.validUntil || interval.validUntil >= endDate) return true;
    nextUncoveredDate = addIsoDays(interval.validUntil, 1);
  }

  return false;
}

function addIsoDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function publicSimulationCandidate(
  candidate: SimulationCandidate,
): Omit<SimulationCandidate, "unavailabilities"> {
  return {
    id: candidate.id,
    name: candidate.name,
    rank: candidate.rank,
    category: candidate.category,
    entryDate: candidate.entryDate,
    canAuxiliary: candidate.canAuxiliary,
    canDriver: candidate.canDriver,
  };
}

export function validateSimulationDays(
  rawDays: unknown,
  candidates: SimulationCandidate[],
  startDate: string,
  endDate: string,
): { days: SimulationDay[]; counts: Array<{
  id: string;
  name: string;
  rank: string;
  category: ScaleEligibilityRecord["category"];
  auxiliary: number;
  driver: number;
  total: number;
}> } {
  if (!Array.isArray(rawDays)) {
    throw new Error("O motor retornou uma lista de dias inválida.");
  }
  const expectedDates = getPeriodDates(startDate, endDate);
  if (rawDays.length !== 0 && rawDays.length !== expectedDates.length) {
    throw new Error("O motor retornou uma escala incompleta.");
  }

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const assignedDates = new Map<string, number[]>();
  const counts = new Map(
    candidates.map((candidate) => [
      candidate.id,
      { auxiliary: 0, driver: 0 },
    ]),
  );
  const days: SimulationDay[] = [];

  for (const rawDay of rawDays) {
    if (!isRecord(rawDay) || typeof rawDay.date !== "string") {
      throw new Error("O motor retornou um dia inválido.");
    }
    if (!expectedDates.includes(rawDay.date) || days.some((day) => day.date === rawDay.date)) {
      throw new Error("O motor retornou uma data duplicada ou fora do período.");
    }

    const auxiliary = resolveAssignment(
      rawDay.auxiliary,
      "auxiliary",
      rawDay.date,
      byId,
    );
    const driver = resolveAssignment(
      rawDay.driver,
      "driver",
      rawDay.date,
      byId,
    );
    if (auxiliary.id === driver.id) {
      throw new Error("O motor atribuiu as duas funções ao mesmo militar no dia.");
    }

    for (const assignment of [auxiliary, driver]) {
      const dates = assignedDates.get(assignment.id) ?? [];
      const dayIndex = expectedDates.indexOf(rawDay.date);
      if (dates.some((previous) => Math.abs(dayIndex - previous) < 4)) {
        throw new Error("O resultado viola o descanso mínimo de quatro dias.");
      }
      dates.push(dayIndex);
      assignedDates.set(assignment.id, dates);
      const count = counts.get(assignment.id);
      if (!count) throw new Error("O motor retornou um militar desconhecido.");
      count[assignment === auxiliary ? "auxiliary" : "driver"] += 1;
    }

    days.push({ date: rawDay.date, auxiliary, driver });
  }

  days.sort((left, right) => left.date.localeCompare(right.date));
  if (days.length > 0 && days.some((day, index) => day.date !== expectedDates[index])) {
    throw new Error("O resultado não cobre exatamente os dez dias solicitados.");
  }

  return {
    days,
    counts: candidates.map((candidate) => {
      const count = counts.get(candidate.id);
      if (!count) throw new Error("Não foi possível calcular os totais.");
      return {
        id: candidate.id,
        name: candidate.name,
        rank: candidate.rank,
        category: candidate.category,
        ...count,
        total: count.auxiliary + count.driver,
      };
    }),
  };
}

function resolveAssignment(
  value: unknown,
  role: "auxiliary" | "driver",
  serviceDate: string,
  candidates: Map<string, SimulationCandidate>,
): SimulationAssignment {
  if (!isRecord(value) || typeof value.member_id !== "string") {
    throw new Error("O motor retornou uma designação ausente ou inválida.");
  }
  const candidate = candidates.get(value.member_id);
  if (!candidate) {
    throw new Error("O motor retornou um UUID que não foi selecionado.");
  }
  if (
    (role === "auxiliary" && !candidate.canAuxiliary) ||
    (role === "driver" && !candidate.canDriver) ||
    candidate.entryDate > serviceDate ||
    candidate.unavailabilities.some(
      (item) => item.startDate <= serviceDate && item.endDate >= serviceDate,
    )
  ) {
    throw new Error("O motor retornou uma designação inelegível ou indisponível.");
  }
  return {
    id: candidate.id,
    name: candidate.name,
    rank: candidate.rank,
    category: candidate.category,
  };
}

function getPeriodDates(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    start.toISOString().slice(0, 10) !== startDate ||
    end.toISOString().slice(0, 10) !== endDate
  ) {
    throw new Error("O período da simulação contém datas inválidas.");
  }
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days !== 10) {
    throw new Error("O período da simulação deve conter dez dias.");
  }
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start.getTime() + index * 86_400_000);
    return date.toISOString().slice(0, 10);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
