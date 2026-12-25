# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

`pnpm` + Turborepo v2 monorepo on Node 22+ with latest TypeScript.
- `apps/web` (`stepfield.dev`): Next.js App Router, TypeScript, Tailwind CSS, `motion`, `lucide-react`. Static/RSC-first marketing surface with zero auth, database, or backend routes.
- `apps/app` (`console.stepfield.dev`): TanStack Start v1.0 (Vite 8 + Nitro Node server), TanStack Query v5, `@tanstack/react-virtual`, `@xyflow/react`, `recharts`, `cmdk`, `@stepfield/ui`, `@stepfield/auth/client`, `@stepfield/contracts`, and `@stepfield/connectors`.
- `apps/api` (`api.stepfield.dev` + `auth.stepfield.dev` host alias): Hono v5, Better Auth `1.7.31`, Drizzle ORM (`pg`), Redis, Resend REST email, Inngest v4, SSE live updates, topological stack deployer, analytics aggregator, and Remote MCP Streamable HTTP (`@modelcontextprotocol/server` v2) at `https://api.stepfield.dev/mcp`.
- `packages/ui` (`@stepfield/ui`): Internal JIT package exporting `./tokens.css`, `./logo`, and Radix UI primitives.
- `packages/db` (`@stepfield/db`): Internal JIT package with Drizzle ORM (`pg`), PostgreSQL schemas `auth`, `public`, and `audit` (append-only triggers + `NULLS NOT DISTINCT` vault & analytics uniqueness).
- `packages/auth` (`@stepfield/auth`): Internal JIT package wrapping Better Auth (`1.7.31`) for multi-tenant organizations, RBAC, org-scoped API keys, passkeys, 2FA, platform admin, and Remote MCP OAuth 2.1 (`@better-auth/mcp` + `@better-auth/cimd`) with `org_id` JWT claims and per-membership revocation epochs.
- `packages/crypto` (`@stepfield/crypto`): AES-256-GCM envelope encryption with per-row DEK + tenant AAD + KEK rotation ring and secret redaction.
- `packages/contracts` (`@stepfield/contracts`): Shared Zod v4 API, event, connection, operations, deploy, analytics, and governance schemas.
- `packages/connectors` (`@stepfield/connectors`): 17-provider least-privilege catalog with live Core Full-Stack Pack provisioning & deploy adapters (Vercel, Render, Railway, Neon, Supabase, Upstash, Cloudflare DNS) and live analytics fetchers (PostHog, Google Analytics 4, Sentry, Better Stack, Resend, Neon, Upstash).

## Users

- **Solo developers, AI-native builders, and indie hackers**: Shipping across multiple hosted providers (Vercel, Render, Railway, Neon, Supabase, Upstash, Cloudflare DNS, etc.) who want one-click whole-stack deployment and unified analytics without giving up ownership of their cloud accounts.
- **Technical founders & small engineering teams**: Need a visual multi-cloud Infra Board, strict project-scoped deployment tracking, combined & per-project analytics with AI production insights, and safe Remote MCP guardrails for their own AI coding assistants.
- **Multi-app agencies**: Operating client apps across mixed hosting stacks who want isolated project boards, combined portfolio analytics, and append-only auditability.

## Product Purpose

Stepfield is a unified multi-cloud deployment, analytics, and Remote MCP control plane—**where the infrastructure stays yours**. Users connect GitHub and their own cloud accounts, design and one-click deploy whole stacks on a visual Project Infra Board (with env vars wired server-side), inspect all-projects combined and project-wise analytics powered by built-in **AI production insights**, and connect **their own AI coding agents** (Claude Code, OpenAI Codex, Cursor) via OAuth 2.1 Remote MCP.

## Positioning

Unlike walled-garden PaaS hosts that lock your code and databases into proprietary infrastructure—or fragmented dashboards that only show metrics without deploying—Stepfield orchestrates deployments directly into **your own accounts** (zero lock-in), tracks strictly the GitHub repos attached to your projects plus Stepfield-triggered deploys, analyzes combined and project-wise analytics with built-in AI production insights, and lets your own coding agents operate safely over Remote MCP behind human approval gates.

## Capabilities and Constraints

- **One-Click Whole-Stack Deploy (Core Pack)**: Live provisioning, server-side env wiring (`DATABASE_URL`, `REDIS_URL`, `NEXT_PUBLIC_API_URL`), and topological DAG deployment across **Neon, Supabase, Upstash, Render, Railway, Vercel, and Cloudflare DNS (DNS-only)** inside the user's own accounts.
- **Visual Project Infra Board**: Persisted dotted canvas per project with `+ Add` (Deploy service / Stack blueprint / Link existing), dashed dependency & env-wiring edges, bottom-left zoom/grid/undo/redo/layers rail, slide-over Service Inspector drawer, and direct human **Deploy Stack** execution (logged in `audit.audit_events`).
- **Strict Scoped Deployment Tracking**: Tracks strictly (1) GitHub Deployments & linked host deploys for repositories added to active Stepfield projects (`projects.repoFullName`), and (2) deployments initiated from Stepfield (`origin: "stepfield"`). Unrelated account repos and background job runs never clutter `deployments`.
- **Combined & Project-Wise Analytics + AI Production Insights**:
  - Main Dashboard (`/$orgSlug`): Combines deployments, service health, PostHog/GA4 traffic, Sentry errors, Better Stack uptime, Resend email delivery, and provider spend across all active projects (`24h` / `7d` / `30d`), paired with built-in AI production insights.
  - Project Detail (`/$orgSlug/projects/$projectSlug`): Isolates all metrics, charts, and AI production insights strictly to that single project.
- **Bring Your Own AI via Remote MCP (`api.stepfield.dev/mcp`)**: OAuth 2.1 + CIMD tools for Claude Code, Codex, and Cursor (`stepfield_topology_get`, `stepfield_analytics_get`, `stepfield_deployments_list`, `stepfield_logs_tail`, `stepfield_deploy_dry_run`, and human-gated proposal tools `stepfield_service_deploy_propose`, `stepfield_stack_deploy_propose`, `stepfield_deploy_rollback_propose`, `stepfield_env_update_propose`).
- **Landing Page (`apps/web`) Constraints**:
  - Strictly dark-only (`color-scheme: dark`), zero auth/database/backend API routes.
  - Honest sample labels on interactive marketing demos; zero fabricated testimonials or fake AI-chat/sentinel claims.

## Product Principles

1. **The infrastructure is yours**: Every deployed app, database, cache, and DNS record runs inside the customer's own provider accounts. Disconnect Stepfield anytime and everything stays online.
2. **Two-tier permission profiles (`Monitor` vs `Deploy`)**: Scoped read access by default; explicit opt-in `Deploy` scopes unlock provisioning, env wiring, and deploys.
3. **Human direct control, AI human-gated**: Signed-in operators deploy directly from the Project Infra Board (after a staged DAG preview, audited in `audit.audit_events`), while AI agents over Remote MCP always queue proposals in `/approvals`.
4. **Zero-noise signal scoping**: Never dump unrelated repos into deployments and never fabricate metrics when an analytics provider is unconnected.
