import { randomUUID } from "node:crypto";
import { addDays } from "@/lib/duty-rosters/continuity";
import type { GenerationJob } from "@/lib/duty-rosters/generation-jobs";
import type {
  SimulationCandidate,
  SimulationResult,
} from "@/lib/duty-rosters/simulation";

export function makeFictitiousScaleJob(
  candidates: SimulationCandidate[],
  startDate = "2026-11-13",
): GenerationJob {
  if (candidates.length < 10) {
    throw new Error("O fixture de escala requer pelo menos dez candidatos fictícios.");
  }

  const counts = candidates.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    rank: candidate.rank,
    category: candidate.category,
    auxiliary: 0,
    driver: 0,
    total: 0,
  }));
  const countById = new Map(counts.map((count) => [count.id, count]));
  const days = Array.from({ length: 10 }, (_, index) => {
    const date = addDays(startDate, index);
    const auxiliary = candidates[index % 5];
    const driver = candidates[5 + (index % 5)];
    for (const [person, role] of [
      [auxiliary, "auxiliary"],
      [driver, "driver"],
    ] as const) {
      const count = countById.get(person.id);
      if (!count) throw new Error("O fixture contém candidato inconsistente.");
      count[role] += 1;
      count.total += 1;
    }
    return {
      date,
      auxiliary: {
        id: auxiliary.id,
        name: auxiliary.name,
        rank: auxiliary.rank,
        category: auxiliary.category,
      },
      driver: {
        id: driver.id,
        name: driver.name,
        rank: driver.rank,
        category: driver.category,
      },
    };
  });
  const result: SimulationResult = {
    status: "PROVISIONAL_VALID_SCALE",
    pocStatus: "L2_CERTIFIED",
    engineStatus: "FEASIBLE",
    mode: "operational_provisional",
    period: { startDate, endDate: addDays(startDate, 9) },
    days,
    counts,
    lastCertifiedPhase: 2,
    phaseStatuses: { total_accumulated: "FEASIBLE" },
    diagnostics: [],
    warnings: ["Resultado fictício de teste."],
    timingsSeconds: { total: 0.1 },
  };
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    createdBy: randomUUID(),
    status: "completed",
    createdAt: now,
    updatedAt: now,
    result,
  };
}
