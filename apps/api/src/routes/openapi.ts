export function buildOpenApiSpec(apiOrigin: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Stepfield Control Plane API",
      version: "1.0.0",
      description:
        "Organization-scoped REST API for Stepfield production monitoring, encrypted provider connections, human-gated approvals, and audit trails.",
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
      "/api/v1/services/{id}": {
        patch: { summary: "Link or unlink a synced service to a project" },
      },
      "/api/v1/connections": {
        get: { summary: "List connected providers (secrets never returned)" },
        post: { summary: "Verify and store envelope-encrypted provider credentials" },
      },
      "/api/v1/connections/catalog": { get: { summary: "List all 17 Stepfield provider connectors" } },
      "/api/v1/connections/{id}/sync": { post: { summary: "Trigger immediate sync for a connection" } },
      "/api/v1/services": { get: { summary: "List synced services" } },
      "/api/v1/topology": { get: { summary: "Graph nodes & edges for the Live Infra Board" } },
      "/api/v1/deployments": { get: { summary: "List synced deployments" } },
      "/api/v1/incidents": { get: { summary: "List correlated incidents" } },
      "/api/v1/logs": { get: { summary: "Redacted live logs across active connectors" } },
      "/api/v1/spend": { get: { summary: "Cross-provider spend snapshots" } },
      "/api/v1/policies": { get: { summary: "List AI agent governance policies" } },
      "/api/v1/approvals": {
        get: { summary: "List human-in-the-loop approval requests" },
        post: { summary: "Propose a mutating production action for approval" },
      },
      "/api/v1/approvals/{id}/decide": { post: { summary: "Approve or reject a pending request (human only)" } },
      "/api/v1/audit-events": { get: { summary: "List immutable workspace audit events" } },
      "/api/v1/stream/events": { get: { summary: "Server-Sent Events live workspace stream" } },
    },
  };
}
