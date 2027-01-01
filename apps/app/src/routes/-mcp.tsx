import { McpWorkspacePanel } from "~/components/mcp-workspace-panel";
import { authClient } from "~/lib/auth-client";

export function McpPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  return (
    <div className="space-y-5">
      <div className="space-y-1 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Remote MCP & Policies
        </h1>
        <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
          Connect Claude Code, OpenAI Codex, or Cursor over OAuth 2.1 + CIMD for strictly
          read-only access to topology, deployments, unified analytics, spend, and redacted logs.
        </p>
      </div>

      <McpWorkspacePanel orgId={orgId} showClientTabs />
    </div>
  );
}
