export function isLocalDevelopmentAdminEnabled(
  nodeEnvironment: string | undefined,
  featureFlag: string | undefined,
  host: string | null,
) {
  if (nodeEnvironment !== "development" || featureFlag !== "true" || !host) {
    return false;
  }

  try {
    const hostname = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "");
    return ["localhost", "127.0.0.1", "::1"].includes(hostname);
  } catch {
    return false;
  }
}

export function isDevelopmentAdminEnabled() {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.ABM_DEV_ADMIN_ENABLED === "true"
  );
}
