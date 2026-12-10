import { connection } from "next/server";
import AccountManagement from "@/components/administration/account-management";
import PortalShell from "@/components/portal/portal-shell";
import { requirePortalPagePermission } from "@/lib/auth/server";
import { portalPermissions } from "@/lib/auth/permissions";

export const instant = false;

export default async function AccountManagementPage() {
  await connection();
  await requirePortalPagePermission(portalPermissions.accounts.manage);
  return (
    <PortalShell>
      <AccountManagement />
    </PortalShell>
  );
}
