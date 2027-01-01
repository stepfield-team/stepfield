import { PaginatedDeploymentsTable } from "~/components/paginated-deployments-table";
import { authClient } from "~/lib/auth-client";

export function DeploymentsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  return (
    <PaginatedDeploymentsTable
      orgId={orgId}
      title="Deployments"
      subtitle="Read-only release history scoped strictly to repositories and services mapped inside your Stepfield projects."
      showProjectColumn
    />
  );
}
