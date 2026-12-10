import {
  apiErrorResponse,
} from "@/lib/personnel/api";
import { getScaleEligibility } from "@/lib/personnel/repository";
import { InputValidationError, isValidIsoDate } from "@/lib/personnel/validation";
import {
  createSimulationCandidates,
  getSimulationEndDate,
  publicSimulationCandidate,
} from "@/lib/duty-rosters/simulation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.generate,
  );
  if (access instanceof Response) return access;

  try {
    const startDate = new URL(request.url).searchParams.get("startDate") ?? "";
    if (!isValidIsoDate(startDate)) {
      throw new InputValidationError("Informe uma data inicial válida.");
    }
    const endDate = getSimulationEndDate(startDate);
    const records = await getScaleEligibility(startDate, endDate, true);
    const candidates = createSimulationCandidates(records, startDate, endDate);
    return Response.json({
      period: { startDate, endDate },
      data: candidates.map(publicSimulationCandidate),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
