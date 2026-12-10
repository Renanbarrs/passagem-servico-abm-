import assert from "node:assert/strict";
import test from "node:test";
import {
  hasPortalPermission,
  portalPermissions,
  portalRoleLabel,
} from "@/lib/auth/permissions";

test("perfis do Portal autorizam operações específicas, não publicação", () => {
  assert.equal(
    hasPortalPermission("portal_admin", portalPermissions.accounts.manage),
    true,
  );
  assert.equal(
    hasPortalPermission("scale_manager", portalPermissions.dutyRoster.review),
    true,
  );
  assert.equal(
    hasPortalPermission(
      "portal_admin",
      portalPermissions.dutyRoster.decideExperimental,
    ),
    true,
  );
  assert.equal(
    hasPortalPermission(
      "scale_manager",
      portalPermissions.dutyRoster.decideExperimental,
    ),
    false,
  );
  assert.equal(
    hasPortalPermission("viewer", portalPermissions.dutyRoster.read),
    true,
  );
  assert.equal(
    hasPortalPermission("viewer", portalPermissions.dutyRoster.generate),
    false,
  );
  assert.equal(
    hasPortalPermission("scale_manager", portalPermissions.accounts.manage),
    false,
  );
  assert.equal(
    hasPortalPermission("viewer", portalPermissions.servicePassage.create),
    true,
  );
  assert.equal(
    hasPortalPermission("scale_manager", portalPermissions.servicePassage.updateOwn),
    true,
  );
  assert.equal(
    hasPortalPermission("viewer", portalPermissions.servicePassage.readAll),
    false,
  );
  assert.equal(
    hasPortalPermission("portal_admin", portalPermissions.servicePassage.readAll),
    true,
  );
  assert.equal(
    hasPortalPermission("portal_admin", portalPermissions.servicePassage.updateOwn),
    true,
  );
  assert.equal(
    hasPortalPermission("admin", portalPermissions.dutyRoster.review),
    false,
  );
  assert.equal(portalRoleLabel("not-a-role"), "Perfil não reconhecido");
});
