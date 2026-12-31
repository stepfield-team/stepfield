import { Link, createFileRoute } from "@tanstack/react-router";
import { EmptyState, primaryButtonClass } from "~/components/ui";
import { AuditPage } from "./audit";
import { BillingPage } from "./-billing";
import { BoardPage } from "./board";
import { ChatDetailPage } from "./-chat-detail";
import { ConnectionsPage } from "./connections";
import { DeploymentsPage } from "./deployments";
import { OverviewPage } from "./index";
import { IncidentsPage } from "./incidents";
import { LogsPage } from "./logs";
import { McpPage } from "./mcp";
import { ProjectDetailPage } from "./-project-detail";
import { ProjectsPage } from "./-projects";
import { ConnectionDetailPage, McpConnectorDetailPage } from "./-connection-detail";
import { SpendPage } from "./spend";

export const Route = createFileRoute("/$orgSlug/$")({
  component: WorkspaceSectionRouter,
});

function WorkspaceSectionRouter() {
  const { orgSlug, _splat } = Route.useParams();
  const clean = (_splat ?? "").replace(/^\/+|\/+$/g, "");
  const parts = clean.split("/").filter(Boolean);
  const section = parts[0] ?? "";
  const sub = parts[1] ?? "";
  const sub2 = parts[2] ?? "";

  if (section === "chats") {
    if (sub) {
      return <ChatDetailPage orgSlug={orgSlug} chatId={sub} />;
    }
    return <OverviewPage />;
  }

  if (section === "projects") {
    if (sub) {
      return (
        <ProjectDetailPage
          orgSlug={orgSlug}
          projectSlug={sub}
          projectTab={sub2 || undefined}
        />
      );
    }
    return <ProjectsPage />;
  }

  if (section === "connections") {
    if (sub === "mcp" && sub2) {
      return <McpConnectorDetailPage orgSlug={orgSlug} agentId={sub2} />;
    }
    if (sub) {
      return <ConnectionDetailPage orgSlug={orgSlug} providerId={sub} />;
    }
    return <ConnectionsPage />;
  }

  switch (section) {
    case "board":
      return <BoardPage />;
    case "deployments":
      return <DeploymentsPage />;
    case "incidents":
      return <IncidentsPage />;
    case "logs":
      return <LogsPage />;
    case "spend":
      return <SpendPage />;
    case "connections":
      return <ConnectionsPage />;
    case "mcp":
      return <McpPage />;
    case "audit":
      return <AuditPage />;
    case "billing":
      return <BillingPage />;
    case "settings":
      return <OverviewPage />;
    default:
      return (
        <div className="py-12">
          <EmptyState
            title="Page not found"
            description={`There is no console view at /${orgSlug}/${clean}.`}
            action={
              <Link to="/$orgSlug" params={{ orgSlug }} className={primaryButtonClass}>
                Back to overview
              </Link>
            }
          />
        </div>
      );
  }
}
