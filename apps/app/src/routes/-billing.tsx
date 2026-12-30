import { Badge } from "@stepfield/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BillingPanel, type BillingSubTab } from "~/components/billing-panel";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export function BillingPage() {
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const orgName = orgs?.find((o) => o.id === orgId)?.name ?? "your workspace";
  const [subTab, setSubTab] = useState<BillingSubTab>(() => {
    if (typeof window === "undefined") return "overview";
    const sp = new URLSearchParams(window.location.search);
    return sp.get("tab") === "plan" ? "plan" : "overview";
  });

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Billing and usage
        </h1>
        {billing.data ? (
          <Badge variant="accent" size="md">
            {billing.data.planName} plan · {billing.data.status}
          </Badge>
        ) : null}
      </div>

      <BillingPanel
        orgId={orgId}
        orgName={orgName}
        subTab={subTab}
        onSubTabChange={setSubTab}
      />
    </div>
  );
}
