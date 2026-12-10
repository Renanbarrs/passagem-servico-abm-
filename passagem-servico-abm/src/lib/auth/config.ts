import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";
import { Pool } from "pg";
import { portalAccessControl, portalAuthRoles } from "@/lib/auth/permissions";

type PortalAuthOptions = {
  bootstrap?: boolean;
};

let authPool: Pool | undefined;

export async function closePortalAuthPool() {
  if (!authPool) return;
  const currentPool = authPool;
  authPool = undefined;
  await currentPool.end();
}

function getLocalAuthPool() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.ABM_DEV_ADMIN_ENABLED !== "true"
  ) {
    throw new Error("A autenticação está disponível somente em desenvolvimento local.");
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("Configure DATABASE_URL em .env.local.");
  }

  let databaseUrl: URL;
  try {
    databaseUrl = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL não contém uma URL válida.");
  }
  if (
    !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
    !["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname) ||
    databaseUrl.pathname !== "/portal_abm_dev"
  ) {
    throw new Error(
      "A autenticação aceita somente o PostgreSQL local portal_abm_dev.",
    );
  }

  authPool ??= new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 3_000,
  });
  return authPool;
}

export function getPortalTrustedOrigins() {
  const configuredUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  let baseUrl: URL;
  try {
    baseUrl = new URL(configuredUrl);
  } catch {
    throw new Error("BETTER_AUTH_URL deve ser uma URL local válida.");
  }

  if (
    baseUrl.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "::1"].includes(baseUrl.hostname) ||
    baseUrl.username ||
    baseUrl.password
  ) {
    throw new Error(
      "A autenticação desta etapa aceita somente origens HTTP locais de desenvolvimento.",
    );
  }

  const origins = new Set([baseUrl.origin]);
  if (baseUrl.hostname === "localhost") {
    baseUrl.hostname = "127.0.0.1";
    origins.add(baseUrl.origin);
  } else if (baseUrl.hostname === "127.0.0.1") {
    baseUrl.hostname = "localhost";
    origins.add(baseUrl.origin);
  }
  return [...origins];
}

export function createPortalAuth(options: PortalAuthOptions = {}) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "Configure BETTER_AUTH_SECRET com pelo menos 32 caracteres aleatórios no ambiente local.",
    );
  }

  const trustedOrigins = getPortalTrustedOrigins();
  const baseURL =
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

  return betterAuth({
    appName: "Portal ABM",
    baseURL,
    basePath: "/api/auth",
    database: getLocalAuthPool(),
    secret,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      disableSignUp: !options.bootstrap,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: false,
    },
    user: {
      modelName: "portal_auth_users",
      fields: {
        emailVerified: "email_verified",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    session: {
      modelName: "portal_auth_sessions",
      expiresIn: 60 * 60 * 8,
      updateAge: 60 * 60,
      freshAge: 60 * 5,
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        impersonatedBy: "impersonated_by",
      },
    },
    account: {
      modelName: "portal_auth_accounts",
      fields: {
        accountId: "account_id",
        providerId: "provider_id",
        userId: "user_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    verification: {
      modelName: "portal_auth_verifications",
      fields: {
        expiresAt: "expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    rateLimit: {
      modelName: "portal_auth_rate_limits",
      storage: "database",
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": {
          window: 10 * 60,
          max: 5,
        },
      },
    },
    advanced: {
      useSecureCookies: new URL(baseURL).protocol === "https:",
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: ["x-abm-client-ip"] },
    },
    plugins: [
      admin({
        ac: portalAccessControl,
        roles: portalAuthRoles,
        adminRoles: ["portal_admin"],
        defaultRole: options.bootstrap ? "portal_admin" : "viewer",
        bannedUserMessage:
          "Esta conta está inativa. Procure um administrador do Portal.",
      }),
    ],
  });
}
