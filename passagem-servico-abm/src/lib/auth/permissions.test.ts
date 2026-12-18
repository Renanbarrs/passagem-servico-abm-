import assert from "node:assert/strict";
import test from "node:test";
import {
  hasPortalPermission,
  isPortalAdministrator,
  portalPermissions,
  portalRoleLabel,
} from "@/lib/auth/permissions";

test("Administrador e Usuário da ABM recebem permissões distintas", () => {
  assert.equal(
    hasPortalPermission(
      "administrator",
      portalPermissions.accounts.manage,
    ),
    true,
  );
  assert.equal(
    hasPortalPermission("administrator", portalPermissions.personnel.manage),
    true,
  );
  assert.equal(
    hasPortalPermission(
      "administrator",
      portalPermissions.dutyRoster.manageManual,
    ),
    true,
  );
  assert.equal(
    hasPortalPermission(
      "administrator",
      portalPermissions.servicePassage.updateAll,
    ),
    true,
  );

  assert.equal(
    hasPortalPermission("user", portalPermissions.accounts.read),
    true,
  );
  assert.equal(
    hasPortalPermission("user", portalPermissions.servicePassage.readAll),
    true,
  );
  assert.equal(
    hasPortalPermission("user", portalPermissions.servicePassage.updateOwn),
    true,
  );
  assert.equal(
    hasPortalPermission("user", portalPermissions.dutyRoster.generate),
    true,
  );
  assert.equal(
    hasPortalPermission("user", portalPermissions.dutyRoster.manageManual),
    false,
  );
  assert.equal(
    hasPortalPermission("user", portalPermissions.personnel.manage),
    false,
  );
  assert.equal(
    hasPortalPermission("user", portalPermissions.accounts.manage),
    false,
  );

  assert.equal(hasPortalPermission("portal_admin", portalPermissions.accounts.manage), false);
  assert.equal(hasPortalPermission("scale_manager", portalPermissions.dutyRoster.read), false);
  assert.equal(hasPortalPermission("viewer", portalPermissions.dutyRoster.read), false);
  assert.equal(hasPortalPermission("admin", portalPermissions.dutyRoster.review), false);
  assert.equal(isPortalAdministrator("administrator"), true);
  assert.equal(isPortalAdministrator("user"), false);
  assert.equal(portalRoleLabel("administrator"), "Administrador");
  assert.equal(portalRoleLabel("user"), "Usuário da ABM");
  assert.equal(portalRoleLabel("not-a-role"), "Perfil não reconhecido");
});
