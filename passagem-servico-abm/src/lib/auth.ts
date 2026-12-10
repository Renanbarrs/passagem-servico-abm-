import "server-only";

import { createPortalAuth } from "@/lib/auth/config";

type PortalAuth = ReturnType<typeof createPortalAuth>;

let authInstance: PortalAuth | undefined;

export function getAuth() {
  authInstance ??= createPortalAuth();
  return authInstance;
}
