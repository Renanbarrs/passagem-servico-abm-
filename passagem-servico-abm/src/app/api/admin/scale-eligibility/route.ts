import {
  apiErrorResponse,
} from "@/lib/personnel/api";
import { getScaleEligibility } from "@/lib/personnel/repository";
import { InputValidationError, isValidIsoDate } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.generate,
  );
  if (access instanceof Response) return access;

  try {
    const search = new URL(request.url).searchParams;
    const startDate = search.get("startDate") ?? "";
    const endDate = search.get("endDate") ?? "";
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
      throw new InputValidationError(
        "Informe as datas do período no formato AAAA-MM-DD.",
      );
    }
    if (endDate < startDate) {
      throw new InputValidationError(
        "A data final não pode anteceder a data inicial.",
      );
    }
    return Response.json({
      data: await getScaleEligibility(startDate, endDate),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
