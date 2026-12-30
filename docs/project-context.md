# Stepfield project context

Stepfield helps a developer answer **“What changed in production, which services did it affect, and what evidence do we have?”** A project can span a GitHub repository, a frontend on Vercel, an API on Railway and a database on Neon. A developer maps those services once, then follows a release through deploys, latency, errors, redacted logs, incidents and spend. An agency can switch from that project to its whole portfolio. A coding assistant can inspect the same production signals through Remote MCP.

**The customer keeps control of their infrastructure.** Connectors observe existing resources. Never provision, deploy, roll back, restart, change DNS, retrieve runtime environment variables or expose raw credentials. Stepfield owns its workspace membership, connection records, board mappings, incident state, policies, billing and telemetry. Editing a board edge changes a Stepfield record. It has no effect on the customer's network. Deploying Stepfield itself is a separate operational workflow.

Use [AGENTS.md](../AGENTS.md) for engineering rules, [PRODUCT.md](../PRODUCT.md) for intent and [DESIGN.md](../DESIGN.md) for visual guidance. This guide describes the implementation inspected on 2026-12-30 at `717c006` plus local edits. See the [differences to watch](#differences-to-watch) before relying on older descriptions.

## Three hosted applications and an optional collector

```mermaid
flowchart LR
  Web["Next.js site"] -->|Sign up or sign in| App["TanStack console"]
  App -->|Session and workspace| Auth["auth.stepfield.dev"]
  App -->|REST and SSE| API["api.stepfield.dev"]
  Agent["Coding assistant"] -->|OAuth and consent| Auth
  Agent -->|Streamable HTTP /mcp| API
  subgraph Hono["apps/api · HTTP and optional worker roles"]
    Auth
    API
    Sync["Provider and telemetry jobs"]
    API --> Sync
  end
  Auth --> PG[("PostgreSQL")]
  Auth --> Redis[("Redis")]
  API --> PG
  API --> Redis
  Sync -->|Read| Cloud["Customer providers"]
  Sync --> PG
  Sync --> Redis
  Collector["apps/agent or customer exporter"] -->|Service ingest key| API
  API -->|Push ingest| VM
  API -->|Push ingest| CH
  Sync --> VM[("VictoriaMetrics")]
  Sync --> CH[("ClickHouse")]
  API -->|Query| VM
  API -->|Query| CH
```

| Application | Local dev → container port | Direct workspace dependencies | Start reading |
| --- | --- | --- | --- |
| `apps/web` · `web` | 3000 → 3200 | ui, icons | [Home composition](../apps/web/src/app/page.tsx), [CTA origins](../apps/web/src/lib/urls.ts), [marketing catalog](../apps/web/src/lib/stack.ts) |
| `apps/app` · `@stepfield/app` | 3001 → 3210 | ui, icons, auth, contracts, connectors | [Router](../apps/app/src/router.tsx), [shell](../apps/app/src/components/app-shell.tsx), [workspace dispatch](../apps/app/src/routes/$orgSlug.$.tsx), [HTTP client](../apps/app/src/lib/api.ts) |
| `apps/api` · `@stepfield/api` | 4200 → 4200 | auth, contracts, connectors, crypto, db, telemetry | [Startup and host routing](../apps/api/src/index.ts), [services and actors](../apps/api/src/context.ts), [v1 routes](../apps/api/src/routes/index.ts), [configuration](../apps/api/src/env.ts) |
| `apps/agent` · `@stepfield/agent` | No listener | None | [Docker sampler](../apps/agent/src/bridge.ts), [OTLP exporter](../apps/agent/src/agent.ts), [installation](monitoring.md) |

- **Web** runs Next.js App Router on `stepfield.dev` and `www.stepfield.dev`. Public product pages and interactive sample data live here, including pricing and `/refund`. Keep it dark, server-first and free of auth, database clients and API routes. Primary CTAs go to the console.
- **Console** runs TanStack Start, Vite and Nitro on `console.stepfield.dev`. TanStack Query owns server state, React Flow renders the Infra Board and Recharts renders analytics. Use shared UI controls, semantic theme tokens and the existing Dark / Light / System preference. Keep server-only modules out of browser imports.
- **API** runs Hono. In production the incoming Host selects Better Auth and issuer discovery on `auth.stepfield.dev` or `/api/v1/*`, `/mcp`, resource discovery and `/api/inngest` on `api.stepfield.dev`. Both hosts reach one service. Local development accepts both sets of routes on port 4200. `/health` is shared.

## Eight shared packages

The [workspace](../pnpm-workspace.yaml) uses `workspace:*` and exports TypeScript source. The apps compile their dependencies directly. Follow each package's `exports` when importing across boundaries.

| Package | Responsibility | Depends on |
| --- | --- | --- |
| [contracts](../packages/contracts/src/index.ts) | Zod v4 types and schemas for connections, projects, operations, board, analytics, governance, billing, events and errors | — |
| [db](../packages/db/src/client.ts) | PostgreSQL pool, Drizzle schemas, migration runner and `@stepfield/db/operators` for a consistent ORM identity | — |
| [auth](../packages/auth/src/server.ts) | Better Auth server, browser client, roles, organization hooks, passkeys, 2FA, API keys, MCP authorization and Redis state | db, contracts |
| [crypto](../packages/crypto/src/index.ts) | Envelope encryption, key versions and redaction | — |
| [connectors](../packages/connectors/src/index.ts) | Provider catalog, connection manifests, OAuth, GitHub App flows, resource adapters and detection | contracts |
| [telemetry](../packages/telemetry/src/index.ts) | Normalization, log parsing, time series and event stores, spike detection | contracts, crypto |
| [ui](../packages/ui/src/index.ts) | Radix and CVA primitives, [tokens](../packages/ui/src/tokens.css), brand, dialogs, toast and skeletons | — |
| [icons](../packages/icons/src/index.ts) | Shared React icons | — |

The console uses `@stepfield/auth/client` and browser-safe connector subpaths. The API builds an `ApiServices` object once and passes it to routers and jobs. The console has its own typed fetch wrapper. Changes to a response usually touch contracts, the Hono handler, the console client and its consuming query. The [OpenAPI document](../apps/api/src/routes/openapi.ts) is maintained by hand.

## How a workspace comes to life

### 1. Sign in and choose an organization

The [auth client](../apps/app/src/lib/auth-client.ts) targets the auth host. Sessions resolve an existing membership when possible. New users without a workspace go through [workspace setup](../apps/app/src/routes/workspace-setup.tsx). Organization creation seeds a default read-only agent policy and a Starter subscription through [auth hooks](../packages/auth/src/hooks.ts). Resend handles transactional email separately from the customer's Resend integration.

The shell resolves `/$orgSlug`, synchronizes the active organization and scopes queries by organization ID. [Workspace routes](../apps/app/src/lib/workspace-routes.ts) define sections and reserved slugs. The console sends cookies and, when supplied, `x-organization-id`. [requireOrgAuth](../apps/api/src/middleware/auth.ts) validates membership and role permissions, or verifies an organization-owned `x-api-key` and uses its reference ID. It rate-limits the actor in Redis. Scope queries by the validated actor's organization. A URL slug alone grants no access.

### 2. Connect a provider

[ConnectProviderDialog](../apps/app/src/components/connect-provider-dialog.tsx) reads [manifests](../packages/connectors/src/manifests.ts) and [catalog entries](../packages/connectors/src/catalog.ts). [Connections routes](../apps/api/src/routes/connections.ts) handle token verification, provider OAuth, GitHub installation selection and manual sync. OAuth starts at `/api/v1/connections/oauth/:provider/start` and returns through `/callback` under the same provider. [Single-use state](../apps/api/src/lib/oauth-state.ts) lives in Redis for ten minutes. The console can poll the attempt when a popup cannot signal its opener.

Login identities live in `auth.account`. Customer integration credentials live in [provider_connections](../packages/db/src/schema/vault.ts). Each payload uses a per-row data key, AES-256-GCM and tenant/provider/account binding. [Credential refresh](../apps/api/src/lib/credentials.ts) runs on the server with Redis locking. Non-null external account IDs are globally unique per provider. Keep provider tokens out of responses, logs, analytics and MCP output.

The [provider IDs](../packages/contracts/src/connections.ts) group into 18 integrations. Capabilities vary by provider and credential scope.

| Area | Providers |
| --- | --- |
| Source and DNS | GitHub, Cloudflare DNS |
| Hosting | Vercel, Render, Railway, Fly.io, Netlify, Coolify |
| Databases and cache | Supabase, Neon, Upstash |
| Jobs | Inngest, Trigger.dev |
| Observability, analytics and email | Sentry, Better Stack, PostHog, Google Analytics, Resend |

### 3. Build the project map and follow releases

[Project routes](../apps/api/src/routes/projects.ts) store an array of repositories and branches in `projects.repositories` JSONB. `repoFullName` and `defaultBranch` support legacy rows. [syncConnection](../apps/api/src/jobs/processor.ts) resolves active project repos, requests their GitHub deployments, upserts discovered services and follows linked hosting deployments. Job runs feed metrics. Connection creation, manual sync, project changes and [verified webhooks](../apps/api/src/routes/webhooks.ts) can trigger work. Discovery and telemetry polling have separate entry points.

The [project page](../apps/app/src/routes/-project-detail.tsx) opens `/$orgSlug/projects/$projectSlug` on the board. [InfraCanvas](../apps/app/src/components/infra-board/infra-canvas.tsx) talks to [board routes](../apps/api/src/routes/board.ts) under `/api/v1/projects/:projectId/board` for layout, detected apps, linking, mapping and edges.

- `services` stores discovered resources per organization, provider and external ID. `project_services` stores many-to-many membership and per-board coordinates. `service_edges` belongs to the individual project. Use [project service helpers](../apps/api/src/lib/project-services.ts) to preserve a shared database or cache when removing it from one board.
- Scalar `projectId` fields remain for compatibility. Check project membership as well as direct IDs in filtered deployments, incidents and analytics. Exclude `legacy_unscoped` deployments. Count a shared service once in workspace totals.
- [Operations routes](../apps/api/src/routes/operations.ts) also power overview, topology, incidents, spend and logs. The console can update Stepfield incident state. Customer resources remain untouched.

### 4. Turn provider evidence into analytics

[analytics-sync.ts](../apps/api/src/jobs/analytics-sync.ts) collects provider samples, spend and incremental log tails. [Normalizers](../packages/telemetry/src/normalizers.ts) and the [log parser](../packages/telemetry/src/log-parser.ts) produce metrics, redacted log rows and HTTP route events. [Synthetic probes](../apps/api/src/jobs/synthetic-probes.ts) check eligible public URLs and TLS. The [detector](../packages/telemetry/src/detector.ts) uses saturation thresholds and rolling median deviations to create evidence for incidents.

| Store | Data and important behavior |
| --- | --- |
| PostgreSQL | `auth` for identity and OAuth, `public` for workspace data, inventory, deployments, probes, spend, policies, billing and webhooks. [Triggers](../packages/db/drizzle/0002_audit_and_member_guards.sql) protect `audit.audit_events` against update, deletion and truncation. |
| Redis | Sessions and API key caching, rate limits, OAuth state, revocation epochs, refresh locks, telemetry cursors and cooldowns. |
| [VictoriaMetrics](../packages/telemetry/src/stores/victoriametrics.ts) | Numeric series with tenant and workload labels. Query windows respect plan limits. |
| [ClickHouse](../packages/telemetry/src/stores/clickhouse.ts) | `sf_logs`, `sf_http_route_events` and `sf_traces` use row expiry. The API initializes their schema separately from Drizzle. |

[Service monitoring](monitoring.md) in project Overview uses [the explorer](../apps/api/src/routes/monitoring.ts) and [service-key ingestion](../apps/api/src/routes/ingest.ts). A project mapping owns keys, shared views and alert rules. In split mode the worker runs scheduled pulls, optional initial history and alert evaluation. The API still handles manual refresh and pushes.

[Inngest functions](../apps/api/src/jobs/inngest.ts) expose sync handlers and a two-minute cron. Without Inngest keys and with telemetry configured, the combined process or worker runs its own two-minute timer. The global Redis lock and organization cooldowns govern actual collection. Starter, Pro and Team use 10, 5 and 2 minute cooldowns respectively. Manual refresh has a separate 30-second cooldown.

- `GET /api/v1/analytics/summary` starts an eligible background sync and returns the current aggregate. `POST /api/v1/analytics/refresh` waits for sync and returns both sync details and a summary. [Analytics queries](../apps/api/src/routes/analytics.ts) combine all three persistent stores. Check provider coverage, mapping, retention, range and granularity before interpreting an empty chart.
- [Workspace overview](../apps/app/src/routes/index.tsx) and the [project panel](../apps/app/src/components/project-analytics-panel.tsx) use different scopes. Project views include overview, API, frontend, database, cache and jobs. `?tab=analytics` also opens overview. [Production insights](../apps/app/src/components/production-insights-card.tsx) currently prioritize deterministic risk and metric evidence.
- `/api/v1/stream/events` sends organization events over SSE to invalidate Query data. The [event bus](../apps/api/src/events.ts) is process-local for HTTP events. In split mode worker events reach API replicas through Redis pub/sub. `/api/v1/logs` prefers retained ClickHouse rows with provider fallback. `/api/v1/logs/stream` polls the provider for the inspector and streams redacted batches and status.

### 5. Give an assistant read-only access

Claude Code, Codex and Cursor connect to `https://api.stepfield.dev/mcp`. Better Auth handles OAuth and CIMD, with optional dynamic registration. Consent binds the active organization to `org_id`. The [guard](../packages/auth/src/verify.ts) checks user, organization and membership revocation epochs. The [MCP server](../apps/api/src/mcp/server.ts) checks claims, scopes and workspace policy, records authorized tool use and redacts results.

| Required scopes | Tools |
| --- | --- |
| `releases:read` | `stepfield_topology_get`, `stepfield_deployments_list`, `stepfield_analytics_get` |
| `logs:read` | `stepfield_logs_tail` |
| `releases:read` and `logs:read` | `stepfield_release_trace` |
| `spend:read` | `stepfield_spend_summary` |

The [default read scopes](../packages/auth/src/mcp.ts) omit spend. Check both token and policy before diagnosing a denied tool. Audit rows are immutable once written. [recordAuditEvent](../packages/auth/src/hooks.ts) catches write errors, and background jobs and manual routes have different audit call sites. Verify coverage for each action.

### 6. Apply plans and billing

[Billing contracts](../packages/contracts/src/billing.ts) define Starter, Pro and Team, quotas, retention, trial and refund windows. Check [billing routes](../apps/api/src/routes/billing.ts), [reconciliation](../apps/api/src/lib/billing.ts), the [Dodo adapter](../apps/api/src/lib/dodo-payments.ts) and [console panel](../apps/app/src/components/billing-panel.tsx) together. Owner/admin users manage hosted checkout, upgrades, scheduled downgrades, cancellations and refunds. `/api/v1/webhooks/dodo` verifies signed events. Verify tenant association and deduplication when handling checkout returns and retries. The web pricing page is separate copy.

## Local development and verification

Use Node 22+, pnpm 12.30.1 and TypeScript `^7.1.2`. The [pnpm hook](../.pnpmfile.cjs) supplies the TS 6 API to the ESLint tooling. Use `pnpm.cmd` on Windows. On a fresh checkout, the sequence is

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd setup:local
pnpm.cmd dev:infra
pnpm.cmd db:migrate
pnpm.cmd dev
```

[Local setup](../scripts/setup-local.mjs) preserves an existing `.env.local`. Check that the database target is local before migrating. The [migration wrapper](../scripts/db-migrate-local.mjs) honors an inherited `DATABASE_URL` first. [Local Compose](../docker-compose.local.yml) starts PostgreSQL 16 on 5434, Redis 7 on 6380, VictoriaMetrics on 8428 and ClickHouse on 8123. `dev:infra:down` stops that stack. `dev:infra:reset` deletes its volumes.

[Console configuration](../apps/app/src/lib/config.ts) falls back to production API, auth and MCP URLs. Use the local `VITE_*` values in [.env.local.example](../.env.local.example) for development. Only public configuration belongs in Vite or `NEXT_PUBLIC_*` variables. Run individual apps with `dev:web`, `dev:app` or `dev:api`.

| Check | Actual coverage |
| --- | --- |
| `pnpm.cmd typecheck` | 12 app and package tasks |
| `pnpm.cmd lint` | Web ESLint only |
| `pnpm.cmd test` | API test script covering monitoring, the collector, billing, email, auth, crypto, telemetry, connectors, repo detection and migration files |
| `pnpm.cmd --filter @stepfield/api exec tsx --test ../app/src/components/infra-board/board-layout.test.ts` | Separate console layout and edge-routing tests |
| `pnpm.cmd build` | Three hosted apps and the optional collector. [Turbo outputs](../turbo.json) include `.next`, `dist` and Nitro's `.output`. |

For UI work follow the full verification matrix in [AGENTS.md](../AGENTS.md) and the [web-specific guidance](../apps/web/AGENTS.md) where applicable. Brand files live in `public/brand`. The checkout contained `docs/assets` screenshots and no `docs/mockups` directory at review time.

## How a change reaches production

[GitHub Actions](../.github/workflows/ci-deploy.yml) selects targets by path. Pull requests to `main` verify changes. Pushes to `main` and manual dispatch can deploy. Markdown-only pushes are ignored. CI installs with the frozen lockfile, runs conditional type checks, web lint when selected, affected builds and the API suite for API changes.

| Changed paths | Selected services |
| --- | --- |
| `apps/web`, `apps/app`, `apps/api` or the corresponding Dockerfile | Respective app |
| `packages/ui`, `packages/icons` | web + app |
| `packages/auth`, `packages/contracts`, `packages/connectors` | app + api |
| `packages/db`, `packages/crypto`, `packages/telemetry` | api |
| Root manifest, lockfile, workspace file, pnpm hook, Turbo config or root `docker-compose.yml` | all three |

The deploy job compares the last successful SHA with the workflow SHA to include missed changes. SSH invokes the VM's Coolify deployment helper. Coolify rebuilds selected services sequentially and Traefik routes the public hosts. The success marker advances after the helper succeeds. Each image has its own revision, so a UI-only change can leave the API on an earlier commit. Root [Compose](../docker-compose.yml) describes a host-network arrangement. The observed production apps run as separate Coolify resources, with a separate Compose stack for telemetry.

- [Web image](../dockerfiles/Dockerfile.web) runs Next standalone. [Console image](../dockerfiles/Dockerfile.app) runs Nitro. [API image](../dockerfiles/Dockerfile.api) runs the [esbuild bundle](../apps/api/build.mjs) with external production dependencies and bundled SQL migrations.
- [API startup](../apps/api/src/index.ts) applies the [Drizzle journal](../packages/db/drizzle/meta/_journal.json) unless `STEPFIELD_AUTO_MIGRATE=false`. The database client takes an advisory lock. Keep new SQL and journal entries together. Check compatibility while old and new processes overlap.
- When changing the dependency graph, check both sets of workflow path filters, Dockerfile copies, package exports and API build externals. Manual filters can differ from the dependency graph. For example, auth depends on db, while db-only changes select the API.

## Differences to watch

- **GitHub permissions.** Product guidance excludes Contents access. The existing [repository detector](../packages/connectors/src/repo-detector.ts) uses Git trees and selected Contents reads, and the [manifest](../packages/connectors/src/manifests.ts) describes that permission. Keep deployment tracking independent of source inspection. Resolve the scope discrepancy before expanding access or promising metadata-only detection.
- **Product descriptions.** Some documents say 17 providers. The contracts, catalog, manifests, adapter switch and web directory include Coolify as the eighteenth. The web directory has its own identifiers. Update it explicitly when changing integrations.
- **Older design examples.** Deployment controls, environment wiring and approval concepts in historical examples were retired by [migration 0008](../packages/db/drizzle/0008_read_only_observability.sql). [0010](../packages/db/drizzle/0010_shared_project_services.sql) added shared services and [0011](../packages/db/drizzle/0011_drop_legacy_postgres_metrics.sql) removed legacy Postgres analytics tables.
- **Working tree versus live code.** Start with `git status --short --branch` and `git diff --stat`. Check current service revisions before debugging production. A dated deployment note may be present locally at `.codex/deployment.local.md`. Keep credentials, raw environment dumps, customer data and private infrastructure identifiers out of this guide.
