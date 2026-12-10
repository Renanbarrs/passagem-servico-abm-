import { connection } from "next/server";
import PersonnelAdmin from "@/components/personnel/personnel-admin";
import PortalShell from "@/components/portal/portal-shell";
import { requirePortalPagePermission } from "@/lib/auth/server";
import { portalPermissions } from "@/lib/auth/permissions";

export const instant = false;

export default async function PersonnelAdminPage() {
  await connection();
  await requirePortalPagePermission(portalPermissions.personnel.manage);
  return (
    <PortalShell>
      <PersonnelAdmin />
    </PortalShell>
  );
}
