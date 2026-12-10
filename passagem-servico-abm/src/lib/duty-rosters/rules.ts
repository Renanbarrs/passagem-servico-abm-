import type { DutyRoster } from "@/lib/duty-rosters/types";

export function validateDutyRosterParticipants(
  roster: Pick<DutyRoster, "auxiliaryId" | "driverId">,
): string | null {
  if (roster.auxiliaryId && roster.auxiliaryId === roster.driverId) {
    return "Auxiliar e Condutor devem ser militares diferentes no mesmo dia.";
  }
  return null;
}
