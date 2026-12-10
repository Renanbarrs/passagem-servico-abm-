import PassageHistory from "@/components/passage-history";
import PortalShell from "@/components/portal/portal-shell";

export default function PassageHistoryPage() {
  return (
    <PortalShell>
      <div className="mx-auto max-w-6xl px-3 py-5 sm:px-6 sm:py-8 lg:px-8">
        <PassageHistory />
      </div>
    </PortalShell>
  );
}
