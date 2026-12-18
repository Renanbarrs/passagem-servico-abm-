import { readJson } from "@/lib/personnel/api";
import {
  AccountConflictError,
  AccountCompensationError,
  AccountInputError,
  AccountNotFoundError,
  parsePortalAccountPatch,
  updatePortalAccount,
} from "@/lib/auth/accounts";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/personnel/validation";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.accounts.manage,
  );
  if (access instanceof Response) return access;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return Response.json({ error: "Identificador de conta inválido." }, { status: 400 });
  }

  try {
    const patch = parsePortalAccountPatch(await readJson(request));
    const account = await updatePortalAccount(
      id,
      patch,
      access,
    );
    return Response.json({ data: account });
  } catch (error) {
    if (
      error instanceof AccountInputError ||
      error instanceof AccountConflictError
    ) {
      return Response.json(
        { error: error.message },
        { status: error instanceof AccountConflictError ? 409 : 400 },
      );
    }
    if (error instanceof AccountNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof AccountCompensationError) {
      console.error("Falha na compensação da atualização de conta do Portal ABM.");
      return Response.json(
        { error: "Não foi possível concluir nem reverter a atualização da conta." },
        { status: 503 },
      );
    }
    console.error(
      "Falha na atualização de conta do Portal ABM:",
      error instanceof Error ? error.name : "erro não identificado",
    );
    return Response.json(
      { error: "Não foi possível atualizar a conta no banco local." },
      { status: 503 },
    );
  }
}
