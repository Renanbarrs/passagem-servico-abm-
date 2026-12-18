import { readJson } from "@/lib/personnel/api";
import {
  AccountConflictError,
  AccountInputError,
  AccountCompensationError,
  createPortalAccount,
  listPortalAccounts,
  parseNewPortalAccount,
} from "@/lib/auth/accounts";
import { requirePortalPermission } from "@/lib/auth/guard";
import { portalPermissions } from "@/lib/auth/permissions";

export async function GET(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.accounts.read,
  );
  if (access instanceof Response) return access;

  try {
    return Response.json({
      data: await listPortalAccounts(),
    });
  } catch (error) {
    return accountErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const access = await requirePortalPermission(
    request,
    portalPermissions.accounts.manage,
  );
  if (access instanceof Response) return access;

  try {
    const input = parseNewPortalAccount(await readJson(request));
    const account = await createPortalAccount(input, access, request.headers);
    return Response.json({ data: account }, { status: 201 });
  } catch (error) {
    return accountErrorResponse(error);
  }
}

function accountErrorResponse(error: unknown) {
  if (error instanceof AccountInputError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof AccountConflictError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  if (isBetterAuthClientError(error)) {
    return Response.json(
      { error: "Não foi possível criar ou consultar a conta. Verifique os dados." },
      { status: error.statusCode === 409 ? 409 : 400 },
    );
  }
  if (error instanceof AccountCompensationError) {
    console.error("Falha na compensação de criação de conta do Portal ABM.");
    return Response.json(
      { error: "Não foi possível concluir nem reverter a criação da conta." },
      { status: 503 },
    );
  }
  console.error(
    "Falha na API de contas do Portal ABM:",
    error instanceof Error ? error.name : "erro não identificado",
  );
  return Response.json(
    { error: "Não foi possível concluir a operação de contas no banco local." },
    { status: 503 },
  );
}

function isBetterAuthClientError(
  error: unknown,
): error is { name: string; statusCode: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "APIError" &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  );
}
