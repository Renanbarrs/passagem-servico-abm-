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
    manageManual: "duty_roster:manage_manual",
    manageAll: "duty_roster:manage_all",
    review: "duty_roster:review",
    archive: "duty_roster:archive",
    audit: "duty_roster:audit",
    decideExperimental: "duty_roster:decide_experimental",
  },
  accounts: {
    read: "accounts:read",
    manage: "accounts:manage",
  },
  servicePassage: {
    create: "service_passage:create",
    readAll: "service_passage:read_all",
    updateOwn: "service_passage:update_own",
    updateAll: "service_passage:update_all",
  },
} as const;

export type PortalPermission =
  | "personnel:read"
  | "personnel:manage"
  | "duty_roster:read"
  | "duty_roster:generate"
  | "duty_roster:manage_manual"
  | "duty_roster:manage_all"
  | "duty_roster:review"
  | "duty_roster:archive"
  | "duty_roster:audit"
  | "duty_roster:decide_experimental"
  | "accounts:read"
  | "accounts:manage"
  | "service_passage:create"
  | "service_passage:read_all"
  | "service_passage:update_own"
  | "service_passage:update_all";

export const portalRoles = {
  administrator: [
    portalPermissions.personnel.read,
    portalPermissions.personnel.manage,
    portalPermissions.dutyRoster.read,
    portalPermissions.dutyRoster.generate,
    portalPermissions.dutyRoster.manageManual,
    portalPermissions.dutyRoster.manageAll,
    portalPermissions.dutyRoster.review,
    portalPermissions.dutyRoster.archive,
    portalPermissions.dutyRoster.audit,
    portalPermissions.dutyRoster.decideExperimental,
    portalPermissions.accounts.read,
    portalPermissions.accounts.manage,
    portalPermissions.servicePassage.create,
    portalPermissions.servicePassage.readAll,
    portalPermissions.servicePassage.updateOwn,
    portalPermissions.servicePassage.updateAll,
  ],
  user: [
    portalPermissions.personnel.read,
    portalPermissions.dutyRoster.read,
    portalPermissions.dutyRoster.generate,
    portalPermissions.dutyRoster.review,
    portalPermissions.dutyRoster.archive,
    portalPermissions.dutyRoster.audit,
    portalPermissions.dutyRoster.decideExperimental,
    portalPermissions.accounts.read,
    portalPermissions.servicePassage.create,
    portalPermissions.servicePassage.readAll,
    portalPermissions.servicePassage.updateOwn,
  ],
} as const;

export type PortalRole = keyof typeof portalRoles;
export type PortalActor = {
  id: string;
  name: string;
  email: string;
  role: PortalRole;
};

export const portalAccessControl = createAccessControl({
  ...defaultStatements,
  personnel: ["read", "manage"],
  dutyRoster: [
    "read",
    "generate",
    "manage_manual",
    "manage_all",
    "review",
    "archive",
    "audit",
    "decide_experimental",
  ],
  accounts: ["read", "manage"],
  servicePassage: ["create", "read_all", "update_own", "update_all"],
} as const);

export const portalAuthRoles = {
  administrator: portalAccessControl.newRole({
    user: ["create", "list", "set-role", "ban", "get", "update"],
    session: ["list", "revoke"],
    personnel: ["read", "manage"],
    dutyRoster: [
      "read",
      "generate",
      "manage_manual",
      "manage_all",
      "review",
      "archive",
      "audit",
      "decide_experimental",
    ],
    accounts: ["read", "manage"],
    servicePassage: ["create", "read_all", "update_own", "update_all"],
  }),
  user: portalAccessControl.newRole({
    user: [],
    session: [],
    personnel: ["read"],
    dutyRoster: [
      "read",
      "generate",
      "review",
      "archive",
      "audit",
      "decide_experimental",
    ],
    accounts: ["read"],
    servicePassage: ["create", "read_all", "update_own"],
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
    case "administrator":
      return "Administrador";
    case "user":
      return "Usuário da ABM";
    default:
      return "Perfil não reconhecido";
  }
}

export function isPortalAdministrator(role: unknown): role is "administrator" {
  return role === "administrator";
}
