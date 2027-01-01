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
        ingestKey: { type: "http", scheme: "bearer", description: "Upload-only service key" },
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
      "/api/v1/ingest/prometheus": {
        post: {
          security: [{ ingestKey: [] }],
          summary: "Prometheus remote write v1 with service ingest key",
        },
      },
      "/api/v1/ingest/otlp/v1/{signal}": {
        post: {
          security: [{ ingestKey: [] }],
          summary: "OTLP/HTTP metrics, logs or traces with service ingest key",
        },
      },
      "/api/v1/ingest/logs/{provider}": {
        post: {
          security: [{ ingestKey: [] }],
          summary: "JSON, NDJSON or text log drain with service ingest key",
        },
      },
      "/api/v1/projects/{projectId}/monitoring": {
        get: { summary: "List monitoring configuration" },
        post: { summary: "Create an ingest key, saved view or alert" },
      },
      "/api/v1/projects/{projectId}/monitoring/{id}": {
        delete: { summary: "Remove monitoring configuration" },
      },
      "/api/v1/projects/{projectId}/explore": {
        post: { summary: "Query scoped metrics, structured logs and traces" },
      },
      "/api/v1/me": { get: { summary: "Current authenticated user & active org" } },
      "/api/v1/overview": { get: { summary: "Workspace counts, recent deployments & open incidents" } },
      "/api/v1/analytics/summary": {
        get: {
          summary: "Unified analytics across all projects or one project",
          description: "Use range=7d and view=overview without custom time bounds or granularity for only overview KPIs and the deployment series.",
        },
      },
      "/api/v1/billing": { get: { summary: "Active Dodo Payments plan tier, entitlements, live quota usage, and invoices" } },
      "/api/v1/billing/checkout": { post: { summary: "Create a hosted Dodo Payments checkout session (owner/admin only)" } },
      "/api/v1/billing/verify": { post: { summary: "Reconcile a completed Dodo checkout return with tenant ownership checks" } },
      "/api/v1/billing/preview-change": { post: { summary: "Preview live proration or scheduled date before switching plans (owner/admin only)" } },
      "/api/v1/billing/change-plan": { post: { summary: "Upgrade via hosted checkout or schedule downgrade at next billing date (owner/admin only)" } },
      "/api/v1/billing/cancel-scheduled-change": { post: { summary: "Cancel a pending scheduled plan downgrade (owner/admin only)" } },
      "/api/v1/billing/portal": { post: { summary: "Create a Dodo Payments customer portal session URL (owner/admin only)" } },
      "/api/v1/billing/cancel": { post: { summary: "Schedule subscription cancellation at next billing date (owner/admin only)" } },
      "/api/v1/billing/cancel-and-refund": { post: { summary: "Cancel immediately and submit a full 7-day refund via Dodo Payments (owner/admin only)" } },
      "/api/v1/billing/resume": { post: { summary: "Resume a subscription scheduled for cancellation (owner/admin only)" } },
      "/api/v1/webhooks/dodo": { post: { summary: "Standard Webhooks endpoint for Dodo Payments subscription & payment events" } },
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
