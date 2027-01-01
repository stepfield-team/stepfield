import { Link, createFileRoute, lazyRouteComponent } from "@tanstack/react-router";
import { EmptyState, primaryButtonClass } from "~/components/ui";

const AuditPage = lazyRouteComponent(() => import("./-audit"), "AuditPage");
const BillingPage = lazyRouteComponent(() => import("./-billing"), "BillingPage");
const BoardPage = lazyRouteComponent(() => import("./-board"), "BoardPage");
const ChatDetailPage = lazyRouteComponent(() => import("./-chat-detail"), "ChatDetailPage");
const ConnectionsPage = lazyRouteComponent(() => import("./-connections"), "ConnectionsPage");
const DeploymentsPage = lazyRouteComponent(() => import("./-deployments"), "DeploymentsPage");
const OverviewPage = lazyRouteComponent(() => import("./-overview"), "OverviewPage");
const IncidentsPage = lazyRouteComponent(() => import("./-incidents"), "IncidentsPage");
const LogsPage = lazyRouteComponent(() => import("./-logs"), "LogsPage");
const McpPage = lazyRouteComponent(() => import("./-mcp"), "McpPage");
const ProjectDetailPage = lazyRouteComponent(
  () => import("./-project-detail"),
  "ProjectDetailPage",
);
const ProjectsPage = lazyRouteComponent(() => import("./-projects"), "ProjectsPage");
const ConnectionDetailPage = lazyRouteComponent(
  () => import("./-connection-detail"),
  "ConnectionDetailPage",
);
const McpConnectorDetailPage = lazyRouteComponent(
  () => import("./-connection-detail"),
  "McpConnectorDetailPage",
);
const SpendPage = lazyRouteComponent(() => import("./-spend"), "SpendPage");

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
        <ProjectDetailPage orgSlug={orgSlug} projectSlug={sub} projectTab={sub2 || undefined} />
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
