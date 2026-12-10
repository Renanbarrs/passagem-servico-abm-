import { apiErrorResponse } from "@/lib/personnel/api";
import { listPersonnelOptions } from "@/lib/personnel/repository";
import { InputValidationError, isValidIsoDate } from "@/lib/personnel/validation";
import type { PersonnelCategory } from "@/lib/personnel/ranks";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.personnel.read,
  );
  if (access instanceof Response) return access;

  try {
    const search = new URL(request.url).searchParams;
    const date = search.get("date") ?? "";
    const category = search.get("category") ?? undefined;
    const eligibility = search.get("eligibility") ?? undefined;
    const availableParameter = search.get("availableOnDate");
    const availableOnDate = availableParameter === "true";

    if (!isValidIsoDate(date)) {
      throw new InputValidationError("Informe uma data válida para consultar os militares.");
    }
    if (category && !isPersonnelCategory(category)) {
      throw new InputValidationError("A categoria solicitada é inválida.");
    }
    if (eligibility && !isEligibility(eligibility)) {
      throw new InputValidationError("A habilitação solicitada é inválida.");
    }
    if (
      availableParameter !== null &&
      availableParameter !== "true" &&
      availableParameter !== "false"
    ) {
      throw new InputValidationError("O filtro de disponibilidade é inválido.");
    }
    const categoryFilter =
      category && isPersonnelCategory(category) ? category : undefined;
    const eligibilityFilter =
      eligibility && isEligibility(eligibility) ? eligibility : undefined;

    return Response.json({
      data: await listPersonnelOptions({
        date,
        category: categoryFilter,
        eligibility: eligibilityFilter,
        availableOnDate,
      }),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

function isPersonnelCategory(value: string): value is PersonnelCategory {
  return value === "officer" || value === "enlisted";
}

function isEligibility(
  value: string,
): value is "auxiliary" | "driver" | "auxiliary-or-driver" {
  return (
    value === "auxiliary" ||
    value === "driver" ||
    value === "auxiliary-or-driver"
  );
}
