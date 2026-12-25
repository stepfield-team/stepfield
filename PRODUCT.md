# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

`pnpm` + Turborepo v2 monorepo on Node 22+ with latest TypeScript.
- `apps/web` (`stepfield.dev`): Next.js App Router, TypeScript, Tailwind CSS, `motion`, `lucide-react`. Static/RSC-first marketing surface with zero auth, database, or backend routes.
- `apps/app` (`console.stepfield.dev`): TanStack Start v1.0 (Vite 8 + Nitro Node server), TanStack Query v5, `@tanstack/react-virtual`, `@xyflow/react`, `recharts`, `cmdk`, `@stepfield/ui`, `@stepfield/auth/client`, `@stepfield/contracts`, and `@stepfield/connectors`.
- `apps/api` (`api.stepfield.dev` + `auth.stepfield.dev` host alias): Hono v5, Better Auth `1.7.31`, Drizzle ORM (`pg`), Redis, Resend REST email, Inngest v4, SSE live updates, read-only provider sync, analytics aggregator, and Read-Only Remote MCP Streamable HTTP (`@modelcontextprotocol/server` v2) at `https://api.stepfield.dev/mcp`.
- `packages/ui` (`@stepfield/ui`): Internal JIT package exporting `./tokens.css`, `./logo`, and Radix UI primitives.
- `packages/db` (`@stepfield/db`): Internal JIT package with Drizzle ORM (`pg`), PostgreSQL schemas `auth`, `public`, and `audit` (append-only triggers + `NULLS NOT DISTINCT` vault & analytics uniqueness).
- `packages/auth` (`@stepfield/auth`): Internal JIT package wrapping Better Auth (`1.7.31`) for multi-tenant organizations, RBAC, org-scoped API keys, passkeys, 2FA, platform admin, and Read-Only Remote MCP OAuth 2.1 (`@better-auth/mcp` + `@better-auth/cimd`) with `org_id` JWT claims and per-membership revocation epochs.
- `packages/crypto` (`@stepfield/crypto`): AES-256-GCM envelope encryption with per-row DEK + tenant AAD + KEK rotation ring and secret redaction.
- `packages/contracts` (`@stepfield/contracts`): Shared Zod v4 API, event, connection, operations, board, analytics, and governance schemas.
- `packages/connectors` (`@stepfield/connectors`): 17-provider strictly read-only catalog syncing live infrastructure, deployments, redacted logs, DNS zones, and analytics across Vercel, Render, Railway, Fly.io, Netlify, Cloudflare DNS, GitHub, Neon, Supabase, Upstash, Inngest, Trigger.dev, Sentry, Better Stack, PostHog, Google Analytics 4, and Resend.

## Users

- **Solo developers, AI-native builders, and indie hackers**: Shipping across multiple hosted providers (Vercel, Render, Railway, Neon, Supabase, Upstash, Cloudflare DNS, etc.) who want one read-only analytical command center without granting write access or migrating accounts.
- **Technical founders & small engineering teams**: Need a visual multi-cloud Infra Board mapped from live deployments, strict project-scoped deployment tracking, combined & per-project analytics with AI production insights, and read-only Remote MCP context for their own AI coding assistants.
- **Multi-app agencies**: Operating client apps across mixed hosting stacks who want isolated project boards, combined portfolio analytics, zero secret exposure, and append-only auditability.

## Product Purpose

Stepfield is a **strictly read-only production intelligence, topology, and unified analytics control plane**—where every service stays in your own cloud accounts with zero write access and zero environment-variable reads. Users connect GitHub and their existing cloud providers with minimal read-only scopes, map already-deployed infrastructure onto a visual Project Infra Board, inspect all-projects combined and project-wise analytics powered by built-in **AI production insights** and live SSE redacted log streams, and connect **their own AI coding agents** (Claude Code, OpenAI Codex, Cursor) via OAuth 2.1 Read-Only Remote MCP.

## Positioning

Unlike walled-garden PaaS hosts that lock your code into proprietary infrastructure—or high-risk DevOps automation tools that demand write tokens and environment secrets—Stepfield connects **100% read-only** above your existing accounts, maps your real deployed services onto one visual board, tracks strictly the GitHub repos and services attached to your projects, surfaces combined and project-wise analytics with AI production insights, and gives coding agents strictly read-only live production context over Remote MCP.

## Capabilities and Constraints

- **Strictly Read-Only Architecture**:
  - Zero provisioning, zero one-click deploy, zero remote rollbacks/restarts/deletes, zero DNS writes, and zero environment variable reads across every connector, API route, UI surface, and MCP tool.
  - Minimal provider OAuth/token scopes (e.g., GitHub `Metadata: Read-only`, `Deployments: Read-only`, `Actions: Read-only` with no `Contents` access; Cloudflare `zone.read` + `dns.read` only; Railway `workspace:viewer` + `project:viewer`; Vercel read-only Projects/Deployments/Logs without Environment Variables).
- **Visual Project Infra Board (Live Read-Only Mapping)**: Persisted dotted canvas per project with `+ Map service` picker (smart search + provider filter across synced live services from connected accounts), manual/visual dependency edges, bottom-left zoom/grid/auto-layout/repair-overlaps/undo/redo/layers rail, slide-over Service Inspector drawer (`Deploys`, live SSE `Logs`, `Details` + unlink from board), and double-click quick menu.
- **Strict Scoped Deployment Tracking**: Tracks strictly GitHub Deployments & linked host deploys for repositories attached to active Stepfield projects (`project_repositories` / `projects.repoFullName`). Unrelated account repos never clutter `deployments`.
- **Combined & Project-Wise Analytics + AI Production Insights**:
  - Main Dashboard (`/$orgSlug`): Combines deployments, service health, PostHog/GA4 traffic, Sentry errors, Better Stack uptime, Resend email delivery, and provider spend across all active projects (`24h` / `7d` / `30d`), paired with built-in AI production insights.
  - Project Detail (`/$orgSlug/projects/$projectSlug`): Isolates all metrics, charts, topology, deployments, and AI production insights strictly to that single project.
- **Read-Only Remote MCP (`api.stepfield.dev/mcp`)**: OAuth 2.1 + CIMD server exposing strictly 6 read-only analytical tools for Claude Code, Codex, and Cursor: `stepfield_topology_get`, `stepfield_analytics_get`, `stepfield_deployments_list`, `stepfield_logs_tail`, `stepfield_release_trace`, and `stepfield_spend_summary`. Every call is logged in trigger-protected `audit.audit_events`.
- **Landing Page (`apps/web`) Constraints**:
  - Strictly dark-only (`color-scheme: dark`, preserving alternating light bands on `/integrations`), zero auth/database/backend API routes.
  - Honest sample labels on interactive marketing demos; zero fabricated testimonials or write/deploy claims.

## Product Principles

1. **The infrastructure stays untouched**: Every app, database, cache, and DNS record remains in your own cloud accounts. Stepfield never writes, deploys, or deletes remote resources.
2. **Minimal read-only scopes & zero env-var reads**: Never ask for write tokens, repository `Contents`, or runtime environment variables.
3. **Project-scoped clarity**: Map only the repos and live services that belong to each project; never dump unrelated account noise or fabricate metrics when a provider is unconnected.
4. **Append-only auditability**: Every provider sync, board mapping change, and Remote MCP query lands in `audit.audit_events`.
