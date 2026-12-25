export function buildOpenApiSpec(apiOrigin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Stepfield Control Plane API",
      version: "1.0.0",
      description:
        "Organization-scoped read-only production intelligence & unified analytics API for Stepfield: encrypted provider connections, live Infra Board mapping, deployments, live logs, incidents, spend, and immutable audit trails.",
    },
    servers: [{ url: apiOrigin }],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
        },
        orgApiKey: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
        },
      },
    },
    paths: {
      "/api/v1/me": { get: { summary: "Current authenticated user & active org" } },
      "/api/v1/overview": { get: { summary: "Workspace counts, recent deployments & open incidents" } },
      "/api/v1/analytics/summary": { get: { summary: "Unified analytics across all projects or one project" } },
      "/api/v1/billing": { get: { summary: "Active plan tier, entitlements, and live quota usage" } },
      "/api/v1/projects": {
        get: { summary: "List workspace projects with deployment and service counts" },
        post: { summary: "Create a workspace project (enforces plan quota)" },
      },
      "/api/v1/projects/{idOrSlug}": {
        get: { summary: "Get project details and summary counts" },
        patch: { summary: "Update project metadata or status" },
        delete: { summary: "Delete a project (detaches services and deployments)" },
      },
      "/api/v1/projects/{projectId}/board": {
        get: { summary: "Project Infra Board nodes, visual dependency edges, and connected providers" },
      },
      "/api/v1/projects/{projectId}/board/link": {
        post: { summary: "Map live synced services from connected providers onto the project board" },
      },
      "/api/v1/services/{id}": {
        patch: { summary: "Link or unlink a synced service to a project" },
      },
      "/api/v1/connections": {
        get: { summary: "List connected read-only providers (secrets never returned)" },
        post: { summary: "Verify and store envelope-encrypted read-only provider credentials" },
      },
      "/api/v1/connections/catalog": { get: { summary: "List all 17 Stepfield read-only provider connectors" } },
      "/api/v1/connections/{id}/sync": { post: { summary: "Trigger immediate read-only sync for a connection" } },
      "/api/v1/services": { get: { summary: "List synced services" } },
      "/api/v1/topology": { get: { summary: "Graph nodes & edges for the Live Infra Board" } },
      "/api/v1/deployments": { get: { summary: "List synced deployments" } },
      "/api/v1/incidents": { get: { summary: "List correlated incidents" } },
      "/api/v1/logs": { get: { summary: "Redacted live logs across active connectors" } },
      "/api/v1/logs/stream": { get: { summary: "Server-Sent Events live provider log stream" } },
      "/api/v1/spend": { get: { summary: "Cross-provider spend snapshots" } },
      "/api/v1/policies": { get: { summary: "List read-only AI agent MCP policies" } },
      "/api/v1/audit-events": { get: { summary: "List immutable workspace audit events" } },
      "/api/v1/stream/events": { get: { summary: "Server-Sent Events live workspace stream" } },
    },
  };
}
