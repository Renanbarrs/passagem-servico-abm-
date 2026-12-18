import { apiErrorResponse, readJson } from "@/lib/personnel/api";
import {
  createGenerationJob,
  GenerationJobConflictError,
  toPublicGenerationJob,
} from "@/lib/duty-rosters/generation-jobs";
import { parseContinuityInput } from "@/lib/duty-rosters/continuity";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function POST(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.generate,
  );
  if (access instanceof Response) return access;
  try {
    const input = parseContinuityInput(await readJson(request));
    return Response.json(
      { data: toPublicGenerationJob(createGenerationJob(input, access.id)) },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof GenerationJobConflictError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return apiErrorResponse(error);
  }
}
