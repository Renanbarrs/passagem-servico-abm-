import {
  apiErrorResponse,
  readJson,
} from "@/lib/personnel/api";
import { getGenerationJob } from "@/lib/duty-rosters/generation-jobs";
import {
  listSavedGenerations,
  persistCompletedGenerationJob,
  SavedGenerationOwnershipConflictError,
} from "@/lib/duty-rosters/saved-generations";
import { InputValidationError } from "@/lib/personnel/validation";
import { requirePortalPermission } from "@/lib/auth/guard";
import {
  hasPortalPermission,
  portalPermissions,
} from "@/lib/auth/permissions";

const jobIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.dutyRoster.read,
  );
  if (access instanceof Response) return access;

  try {
    const canManageAll = hasPortalPermission(
      access.role,
      portalPermissions.dutyRoster.manageAll,
    );
    return Response.json({
      data: await listSavedGenerations(access.id, canManageAll),
    });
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
    if (!job.createdBy) {
      return Response.json(
        { error: "A tarefa não tem proprietário autenticado e não pode ser salva." },
        { status: 409 },
      );
    }
    const canManageAll = hasPortalPermission(
      access.role,
      portalPermissions.dutyRoster.manageAll,
    );
    if (!canManageAll && job.createdBy !== access.id) {
      return Response.json(
        { error: "Usuários só podem salvar a própria geração." },
        { status: 403 },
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
    if (error instanceof SavedGenerationOwnershipConflictError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    return apiErrorResponse(error);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
