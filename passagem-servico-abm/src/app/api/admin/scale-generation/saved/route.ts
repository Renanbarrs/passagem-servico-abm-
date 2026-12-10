import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import { getGenerationJob } from "@/lib/duty-rosters/generation-jobs";
import {
  listSavedGenerations,
  persistCompletedGenerationJob,
} from "@/lib/duty-rosters/saved-generations";
import { InputValidationError } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

const jobIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.read,
  );
  if (access instanceof Response) return access;

  try {
    return Response.json({ data: await listSavedGenerations() });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.generate,
  );
  if (access instanceof Response) return access;

  try {
    const body = await readJson(request);
    if (
      !isRecord(body) ||
      Object.keys(body).length !== 1 ||
      typeof body.generationJobId !== "string" ||
      !jobIdPattern.test(body.generationJobId)
    ) {
      throw new InputValidationError(
        "Informe somente o identificador de uma tarefa de geração concluída.",
      );
    }
    const job = getGenerationJob(body.generationJobId);
    if (!job) {
      return Response.json(
        {
          error:
            "A tarefa original não está mais disponível neste processo; nenhum resultado foi inventado ou recuperado.",
        },
        { status: 404 },
      );
    }
    if (job.status !== "completed") {
      return Response.json(
        { error: "Só é possível salvar uma tarefa de geração concluída." },
        { status: 409 },
      );
    }

    const saved = await persistCompletedGenerationJob(job);
    return Response.json(
      { data: saved.draft, created: saved.created },
      { status: saved.created ? 201 : 200 },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
