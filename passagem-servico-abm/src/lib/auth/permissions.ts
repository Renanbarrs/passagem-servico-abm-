import { createAccessControl } from "better-auth/plugins/access";
import {
  defaultStatements,
} from "better-auth/plugins/admin/access";

export const portalPermissions = {
  personnel: {
    read: "personnel:read",
    manage: "personnel:manage",
  },
  dutyRoster: {
    read: "duty_roster:read",
    generate: "duty_roster:generate",
    review: "duty_roster:review",
    archive: "duty_roster:archive",
    audit: "duty_roster:audit",
    decideExperimental: "duty_roster:decide_experimental",
  },
  accounts: {
    manage: "accounts:manage",
  },
  servicePassage: {
    create: "service_passage:create",
    readOwn: "service_passage:read_own",
    updateOwn: "service_passage:update_own",
    readAll: "service_passage:read_all",
  },
} as const;

export type PortalPermission =
  | "personnel:read"
  | "personnel:manage"
  | "duty_roster:read"
  | "duty_roster:generate"
  | "duty_roster:review"
  | "duty_roster:archive"
  | "duty_roster:audit"
  | "duty_roster:decide_experimental"
  | "service_passage:create"
  | "service_passage:read_own"
  | "service_passage:update_own"
  | "service_passage:read_all"
  | "accounts:manage";

export const portalRoles = {
  portal_admin: [
    portalPermissions.personnel.read,
    portalPermissions.personnel.manage,
    portalPermissions.dutyRoster.read,
    portalPermissions.dutyRoster.generate,
    portalPermissions.dutyRoster.review,
    portalPermissions.dutyRoster.archive,
    portalPermissions.dutyRoster.audit,
    portalPermissions.dutyRoster.decideExperimental,
    portalPermissions.accounts.manage,
    portalPermissions.servicePassage.create,
    portalPermissions.servicePassage.readOwn,
    portalPermissions.servicePassage.updateOwn,
    portalPermissions.servicePassage.readAll,
  ],
  scale_manager: [
    portalPermissions.personnel.read,
    portalPermissions.dutyRoster.read,
    portalPermissions.dutyRoster.generate,
    portalPermissions.dutyRoster.review,
    portalPermissions.dutyRoster.archive,
    portalPermissions.dutyRoster.audit,
    portalPermissions.servicePassage.create,
    portalPermissions.servicePassage.readOwn,
    portalPermissions.servicePassage.updateOwn,
  ],
  viewer: [
    portalPermissions.personnel.read,
    portalPermissions.dutyRoster.read,
    portalPermissions.servicePassage.create,
    portalPermissions.servicePassage.readOwn,
    portalPermissions.servicePassage.updateOwn,
  ],
} as const;

export type PortalRole = keyof typeof portalRoles;

export const portalAccessControl = createAccessControl({
  ...defaultStatements,
  personnel: ["read", "manage"],
  dutyRoster: [
    "read",
    "generate",
    "review",
    "archive",
    "audit",
    "decide_experimental",
  ],
  accounts: ["manage"],
  servicePassage: ["create", "read_own", "update_own", "read_all"],
} as const);

export const portalAuthRoles = {
  portal_admin: portalAccessControl.newRole({
    user: ["create", "list", "set-role", "ban", "get", "update"],
    session: ["list", "revoke"],
    personnel: ["read", "manage"],
    dutyRoster: [
      "read",
      "generate",
      "review",
      "archive",
      "audit",
      "decide_experimental",
    ],
    accounts: ["manage"],
    servicePassage: ["create", "read_own", "update_own", "read_all"],
  }),
  scale_manager: portalAccessControl.newRole({
    user: [],
    session: [],
    personnel: ["read"],
    dutyRoster: ["read", "generate", "review", "archive", "audit"],
    accounts: [],
    servicePassage: ["create", "read_own", "update_own"],
  }),
  viewer: portalAccessControl.newRole({
    user: [],
    session: [],
    personnel: ["read"],
    dutyRoster: ["read"],
    accounts: [],
    servicePassage: ["create", "read_own", "update_own"],
  }),
};

export function isPortalRole(value: unknown): value is PortalRole {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(portalRoles, value)
  );
}

export function hasPortalPermission(
  role: unknown,
  permission: PortalPermission,
): boolean {
  if (!isPortalRole(role)) return false;
  const permissions: readonly string[] = portalRoles[role];
  return permissions.includes(permission);
}

export function portalRoleLabel(role: unknown): string {
  switch (role) {
    case "portal_admin":
      return "Administrador do Portal";
    case "scale_manager":
      return "Gestor de Escalas";
    case "viewer":
      return "Consulta";
    default:
      return "Perfil não reconhecido";
  }
}
