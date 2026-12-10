import { getSimulationEndDate, hasUsableSimulationStatus, type SimulationMode } from "@/lib/duty-rosters/simulation";
import { InputValidationError, isValidIsoDate } from "@/lib/personnel/validation";

export type ExactValue = { numerator: number; denominator: number };
export type RoleValues<T> = { auxiliary: T; driver: T; total: T };
export type ContinuityBalance = {
  memberId: string; name: string;
  expected: RoleValues<ExactValue>; credits: RoleValues<number>;
  executed: RoleValues<number>; balance: RoleValues<ExactValue>;
};
export type ContinuityMember = {
  id: string; name: string; entryDate: string; canAuxiliary: boolean; canDriver: boolean;
  unavailabilities: Array<{ startDate: string; endDate: string }>;
};
export type ContinuityService = {
  slotId: string; date: string; role: "auxiliary" | "driver";
  designatedId: string; creditId: string; actualId: string;
};
export type ContinuityEvent = {
  id: string; kind: "sale" | "swap" | "medical";
  slotId: string; otherSlotId: string; replacementId: string;
};
export type ContinuityPeriod = {
  index: number; startDate: string; endDate: string; status: "CLOSED" | "BLOCKED";
  resultStatus: string; engineStatus: string; pocStatus: string; lastCertifiedPhase: number;
  masterSolverTolerance: number; certificationGapTolerance: number;
  inputHash: string; outputHash: string; before: ContinuityBalance[]; after: ContinuityBalance[];
  services: ContinuityService[]; events: ContinuityEvent[];
  duplicateCloseIgnored: boolean; diagnostics: string[];
};
export type ContinuityReport = {
  schemaVersion: 1; simulationOnly: true; scenario: "standard" | "changes"; mode: SimulationMode;
  startDate: string; endDate: string; status: "COMPLETED" | "STOPPED"; closedPeriods: number;
  periods: ContinuityPeriod[]; finalBalances: ContinuityBalance[];
  members: ContinuityMember[]; elapsedSeconds: number;
};
export type ContinuityInput = { kind: "continuity"; startDate: string; mode: SimulationMode; scenario: "standard" | "changes" };

export function parseContinuityInput(value: unknown): ContinuityInput {
  if (!record(value) || Object.keys(value).sort().join(",") !== "confirmed,mode,scenario,startDate" ||
      value.confirmed !== true || !isoDate(value.startDate) ||
      Number(value.startDate.slice(0, 4)) < 1900 || Number(value.startDate.slice(0, 4)) > 9998 ||
      (value.mode !== "certified" && value.mode !== "operational_provisional") ||
      (value.scenario !== "standard" && value.scenario !== "changes")) {
    throw new InputValidationError("Informe data, modo e cenário válidos e confirme o experimento fictício.");
  }
  return { kind: "continuity", startDate: value.startDate, mode: value.mode, scenario: value.scenario };
}

export function addDays(value: string, count: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function isContinuityReport(value: unknown): value is ContinuityReport {
  try { parseContinuityReport(value); return true; } catch { return false; }
}

export function parseContinuityReport(value: unknown, input?: ContinuityInput): ContinuityReport {
  check(record(value) && value.schemaVersion === 1 && value.simulationOnly === true, "Contrato da simulação inválido.");
  check((value.scenario === "standard" || value.scenario === "changes") &&
    (value.mode === "certified" || value.mode === "operational_provisional") &&
    isoDate(value.startDate) && isoDate(value.endDate) &&
    (value.status === "COMPLETED" || value.status === "STOPPED") && integer(value.closedPeriods) &&
    typeof value.elapsedSeconds === "number" && Number.isFinite(value.elapsedSeconds) && value.elapsedSeconds >= 0,
    "Metadados da simulação inválidos.");
  check(Array.isArray(value.members) && value.members.length >= 1 && value.members.length <= 64 && value.members.every(member), "Participantes inválidos.");
  check(Array.isArray(value.periods) && value.periods.length >= 1 && value.periods.length <= 3 && value.periods.every(period), "Períodos inválidos.");
  check(Array.isArray(value.finalBalances) && value.finalBalances.every(balance), "Saldos finais inválidos.");
  const report = value as unknown as ContinuityReport;
  check(report.endDate === addDays(report.startDate, 29), "O experimento deve abranger trinta dias.");
  if (input) check(report.startDate === input.startDate && report.mode === input.mode && report.scenario === input.scenario, "O relatório não corresponde à solicitação.");
  const ids = new Set(report.members.map((item) => item.id));
  check(ids.size === report.members.length, "Participante duplicado.");
  const actualDates = new Map<string, string[]>();
  let previous: ContinuityPeriod | undefined;
  let closed = 0;
  for (const [index, current] of report.periods.entries()) {
    check(current.index === index + 1 && current.startDate === addDays(report.startDate, index * 10) &&
      current.endDate === getSimulationEndDate(current.startDate), "As dezenas não são consecutivas.");
    check(Number.isFinite(current.masterSolverTolerance) && current.masterSolverTolerance > 0 &&
      Number.isFinite(current.certificationGapTolerance) && current.certificationGapTolerance > 0,
      "Tolerâncias da PoC inválidas.");
    for (const rows of [current.before, current.after]) {
      check(rows.length === ids.size && new Set(rows.map((row) => row.memberId)).size === ids.size && rows.every((row) => ids.has(row.memberId)), "Saldos não correspondem à turma.");
      rows.forEach(validateBalance);
    }
    if (previous) {
      check(previous.status === "CLOSED" && current.inputHash === previous.outputHash && sameBalances(current.before, previous.after), "O histórico não foi transportado corretamente.");
    } else {
      check(current.before.every((row) => row.credits.total === 0 && row.executed.total === 0 && row.expected.total.numerator === 0), "O experimento deve iniciar sem histórico.");
    }
    if (current.status === "BLOCKED") {
      check(index === report.periods.length - 1 && current.services.length === 0 && current.events.length === 0 &&
        !current.duplicateCloseIgnored && sameBalances(current.before, current.after) && current.inputHash === current.outputHash,
        "Um período bloqueado não pode alterar o histórico.");
    } else {
      check(hasUsableSimulationStatus({ status: current.resultStatus, engineStatus: current.engineStatus }) &&
        current.duplicateCloseIgnored && current.services.length === 20, "Encerramento sem escala válida ou sem proteção contra duplicação.");
      const slots = new Set<string>();
      const creditDates = new Set<string>();
      for (const service of current.services) {
        check(service.date >= current.startDate && service.date <= current.endDate &&
          service.slotId === `${service.date}/${service.role}` && !slots.has(service.slotId), "Vaga duplicada ou fora do período.");
        slots.add(service.slotId);
        for (const id of [service.creditId, service.actualId, service.designatedId]) {
          const person = report.members.find((item) => item.id === id);
          check(person && person.entryDate <= service.date, "Serviço anterior ao ingresso ou com participante desconhecido.");
        }
        const person = report.members.find((item) => item.id === service.actualId)!;
        check((service.role === "auxiliary" ? person.canAuxiliary : person.canDriver) &&
          !person.unavailabilities.some((item) => item.startDate <= service.date && item.endDate >= service.date), "Execução sem habilitação ou durante afastamento.");
        const dates = actualDates.get(service.actualId) ?? [];
        check(dates.every((day) => Math.abs(Date.parse(day) - Date.parse(service.date)) >= 4 * 86400000), "Descanso violado entre serviços ou períodos.");
        dates.push(service.date); actualDates.set(service.actualId, dates);
        const creditKey = `${service.creditId}/${service.date}`;
        check(!creditDates.has(creditKey), "Dois créditos para o mesmo militar na mesma data.");
        creditDates.add(creditKey);
      }
      for (const role of ["auxiliary", "driver"] as const) {
        let delta: Pair = [BigInt(0), BigInt(1)];
        for (const row of current.after) {
          const old = current.before.find((item) => item.memberId === row.memberId)!;
          const increment = subtract(exact(row.expected[role]), exact(old.expected[role]));
          check(increment[0] >= BigInt(0), "Expectativa acumulada diminuiu.");
          delta = add(delta, increment);
          check(row.credits[role] - old.credits[role] === current.services.filter((s) => s.role === role && s.creditId === row.memberId).length &&
            row.executed[role] - old.executed[role] === current.services.filter((s) => s.role === role && s.actualId === row.memberId).length,
            "Créditos ou execuções não conferem com os serviços.");
        }
        check(equal(delta, [BigInt(10), BigInt(1)]), "Expectativas não conservam dez vagas por função.");
      }
      closed += 1;
    }
    previous = current;
  }
  check(report.closedPeriods === closed && (report.status === "COMPLETED") === (closed === 3) &&
    (report.status !== "STOPPED" || previous?.status === "BLOCKED") && sameBalances(report.finalBalances, previous!.after),
    "Totais finais não correspondem aos encerramentos.");
  return report;
}

type Pair = [bigint, bigint];
const exact = (value: ExactValue): Pair => [BigInt(value.numerator), BigInt(value.denominator)];
const add = (a: Pair, b: Pair): Pair => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]];
const subtract = (a: Pair, b: Pair): Pair => add(a, [-b[0], b[1]]);
const equal = (a: Pair, b: Pair) => a[0] * b[1] === b[0] * a[1];
function validateBalance(row: ContinuityBalance) {
  check(row.credits.total === row.credits.auxiliary + row.credits.driver && row.executed.total === row.executed.auxiliary + row.executed.driver &&
    equal(exact(row.expected.total), add(exact(row.expected.auxiliary), exact(row.expected.driver))), "Total não confere com as funções.");
  for (const role of ["auxiliary", "driver", "total"] as const) {
    check(row.expected[role].numerator >= 0 && equal(exact(row.balance[role]), subtract([BigInt(row.credits[role]), BigInt(1)], exact(row.expected[role]))), "Saldo de justiça incorreto.");
  }
}
function sameBalances(a: ContinuityBalance[], b: ContinuityBalance[]): boolean {
  return a.length === b.length && new Set(a.map((row) => row.memberId)).size === a.length && a.every((row) => {
    const other = b.find((item) => item.memberId === row.memberId);
    return other && ["auxiliary", "driver", "total"].every((key) => {
      const role = key as keyof RoleValues<number>;
      return row.credits[role] === other.credits[role] && row.executed[role] === other.executed[role] &&
        equal(exact(row.expected[role]), exact(other.expected[role])) && equal(exact(row.balance[role]), exact(other.balance[role]));
    });
  });
}
function balance(value: unknown): value is ContinuityBalance {
  return record(value) && text(value.memberId) && text(value.name) && roles(value.expected, fraction) &&
    roles(value.balance, fraction) && roles(value.credits, integer) && roles(value.executed, integer);
}
function member(value: unknown): value is ContinuityMember {
  return record(value) && text(value.id) && text(value.name) && value.name.startsWith("FICTÍCIO ") &&
    isoDate(value.entryDate) && typeof value.canAuxiliary === "boolean" && typeof value.canDriver === "boolean" &&
    Array.isArray(value.unavailabilities) && value.unavailabilities.every((u) => record(u) && isoDate(u.startDate) && isoDate(u.endDate) && u.startDate <= u.endDate);
}
function period(value: unknown): value is ContinuityPeriod {
  return record(value) && integer(value.index) && isoDate(value.startDate) && isoDate(value.endDate) &&
    (value.status === "CLOSED" || value.status === "BLOCKED") && text(value.resultStatus) && text(value.engineStatus) && text(value.pocStatus) &&
    integer(value.lastCertifiedPhase) && value.lastCertifiedPhase <= 5 &&
    typeof value.masterSolverTolerance === "number" && Number.isFinite(value.masterSolverTolerance) &&
    typeof value.certificationGapTolerance === "number" && Number.isFinite(value.certificationGapTolerance) &&
    typeof value.inputHash === "string" && /^[a-f0-9]{64}$/.test(value.inputHash) &&
    typeof value.outputHash === "string" && /^[a-f0-9]{64}$/.test(value.outputHash) &&
    Array.isArray(value.before) && value.before.every(balance) && Array.isArray(value.after) && value.after.every(balance) &&
    typeof value.duplicateCloseIgnored === "boolean" && Array.isArray(value.diagnostics) && value.diagnostics.every((s) => typeof s === "string") &&
    Array.isArray(value.services) && value.services.every((s) => record(s) && isoDate(s.date) &&
      (s.role === "auxiliary" || s.role === "driver") && text(s.slotId) && text(s.designatedId) && text(s.creditId) && text(s.actualId)) &&
    Array.isArray(value.events) && value.events.every((e) => record(e) && text(e.id) && ["sale", "swap", "medical"].includes(String(e.kind)) &&
      text(e.slotId) && typeof e.otherSlotId === "string" && typeof e.replacementId === "string");
}
function roles(value: unknown, predicate: (value: unknown) => boolean) {
  return record(value) && ["auxiliary", "driver", "total"].every((key) => predicate(value[key]));
}
function fraction(value: unknown): value is ExactValue {
  return record(value) && typeof value.numerator === "number" && Number.isSafeInteger(value.numerator) && integer(value.denominator) && value.denominator > 0;
}
function integer(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function text(value: unknown): value is string { return typeof value === "string" && value.length > 0; }
function isoDate(value: unknown): value is string { return typeof value === "string" && isValidIsoDate(value); }
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
