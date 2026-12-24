# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

`pnpm` + Turborepo v2 monorepo on Node 22+ with latest TypeScript.
- `apps/web` (`stepfield.dev`): Next.js App Router, TypeScript, Tailwind CSS, `motion`, `lucide-react`. Static/RSC-first marketing surface with zero auth, database, or backend routes.
- `apps/app` (`console.stepfield.dev`): TanStack Start v1.0 (Vite 8 + Nitro Node server), TanStack Query v5, `@tanstack/react-virtual`, `@xyflow/react`, `recharts`, `cmdk`, `@stepfield/ui`, `@stepfield/auth/client`, `@stepfield/contracts`, and `@stepfield/connectors`.
- `apps/api` (`api.stepfield.dev` + `auth.stepfield.dev` host alias): Hono v5, Better Auth `1.7.31`, Drizzle ORM (`pg`), Redis, Resend REST email, Inngest v4, SSE live updates, and Remote MCP Streamable HTTP (`@modelcontextprotocol/server` v2) at `https://api.stepfield.dev/mcp`.
- `packages/ui` (`@stepfield/ui`): Internal JIT package exporting `./tokens.css` and `./logo`.
- `packages/db` (`@stepfield/db`): Internal JIT package with Drizzle ORM (`pg`), PostgreSQL schemas `auth`, `public`, and `audit` (append-only triggers + `NULLS NOT DISTINCT` vault uniqueness).
- `packages/auth` (`@stepfield/auth`): Internal JIT package wrapping Better Auth (`1.7.31`) for multi-tenant organizations, RBAC, org-scoped API keys, passkeys, 2FA, platform admin, and Remote MCP OAuth 2.1 (`@better-auth/mcp` + `@better-auth/cimd`) with `org_id` JWT claims and per-membership revocation epochs.
- `packages/crypto` (`@stepfield/crypto`): AES-256-GCM envelope encryption with per-row DEK + tenant AAD + KEK rotation ring and secret redaction.
- `packages/contracts` (`@stepfield/contracts`): Shared Zod v4 API, event, connection, operations, and governance schemas.
- `packages/connectors` (`@stepfield/connectors`): 18-provider least-privilege catalog with live GitHub, Vercel, and Cloudflare DNS-only connectors (15 additional connectors marked `planned`).

## Users

- **Solo developers, AI-native builders, and indie hackers**: Shipping across multiple hosted providers (Vercel, Supabase, Stripe, Cloudflare, Sentry, etc.) who want one operational surface without migrating infrastructure or juggling browser tabs.
- **Technical founders & small engineering teams**: Need consistent release readiness, cross-service root-cause tracing, spend visibility, and safe guardrails for AI coding agents without hiring a dedicated platform team.
- **Multi-app agencies**: Operating dozens of client production applications across mixed hosting stacks who need unified uptime, SSL, deployment, and cost visibility.

## Product Purpose

Stepfield is a unified production management platform—an operating layer for modern software production. It connects to a team's existing infrastructure without requiring hosting migration, correlates live operational signals into one release graph, and provides a governed control plane for both human engineers and AI agents.

For `apps/web` (`stepfield.dev`), success means visitors understand what Stepfield does within seconds, verify that it works with their existing stack with zero migration, inspect how release correlation and governed MCP approvals operate, and request early access via the primary CTA (`Connect your stack`).

## Positioning

Unlike PaaS hosts that demand migrating your code and databases—or fragmented observability tools that only alert without governing deploys or AI agents—Stepfield sits directly above your existing providers over OAuth, APIs, webhooks, SDKs, and lightweight agents. It unifies production health, deployment control, cross-provider spend intelligence, and a human-approved MCP/API control layer for Claude Code, Codex, and Cursor in one system.

## Operating Context

Developers evaluate Stepfield while managing live apps spread across Vercel, Render, Railway, Fly.io, Netlify, Cloudflare (strictly DNS management), GitHub (GitHub MCP tools), Supabase, Neon, Upstash, Inngest, Trigger.dev, Sentry, Better Stack, PostHog, Google Analytics, and Resend, alongside terminal/IDE coding agents (Claude Code, Codex, Cursor). They value low-latency technical clarity, inspectable configuration, real operational vocabulary, and zero lock-in.

## Capabilities and Constraints

- **Zero-migration connection**: Connects via OAuth, APIs, webhooks, SDKs, or GitHub/Remote MCP across 17 providers (Vercel, Render, Railway, Fly.io, Netlify, Cloudflare DNS, GitHub MCP, Supabase, Neon, Upstash, Inngest, Trigger.dev, Sentry, Better Stack, PostHog, Google Analytics, Resend). Cloudflare is strictly scoped to DNS management; Vercel Web Analytics is queried through Vercel.
- **Four core capabilities**:
  1. **Unified Production Health & Root-Cause Correlation**: Live deploys, logs, uptime, and errors in one control plane with cross-service root-cause tracing.
  2. **Launch & Deployment Control**: Repo detection, env/secrets sync, DNS/SSL checks, preview environments, readiness gates, and one-click rollbacks.
  3. **Infra Spend & Scaling Intelligence**: Cross-provider cost tracking, traffic/scaling pattern analysis, and spend forecasting.
  4. **Governed AI Agent Control Layer (MCP + API)**: Scoped permissions for Claude Code, Codex, and Cursor with human-in-the-loop approvals and immutable audit logs.
- **v0 Landing Page Constraints**:
  - `apps/web` must not include auth, database connections, or backend API routes.
  - All primary CTAs route to early access (`#early-access` / waitlist modal).
  - Interactive control-plane and MCP policy previews on `apps/web` are clearly labeled as interactive sample workspaces; do not fabricate live backend connections, customer logos, testimonials, or unverified SLA benchmarks. Planned early-access pricing tiers live on `/pricing` (Starter $0, Pro $19/$15, Team $59/$47).

## Brand Commitments

- **Name**: Stepfield (`stepfield.dev`).
- **Tagline**: *"Follow the release."*
- **Identity Asset**: Negative-space stepped staircase mark inside a solid square on an exact 3×3 construction grid, paired with a tight geometric bold neo-grotesque `Stepfield` wordmark.
- **Palette**: Dark-only obsidian tokens in `packages/ui/src/tokens.css` (`#0a0a09`, `#151514`, `#1d1d1b`, `#272725`, `#f6f5f2`, `#a4a29c`, `#ff7d42` signal ember, and `#451c10` deep rust).
- **Voice**: Direct, technical, plain English. Every heading names a concrete operational capability. No marketing fluff, no hype adjectives, no invented social proof.

## Evidence on Hand

- Brand identity sheet defining the negative-space staircase mark, construction grid, wordmark, color swatches, and *"Follow the release."* tagline.
- Confirmed integration list (17 providers + 3 Remote MCP coding agents) and four core product capability definitions.
- **Absences not to fabricate**: No customer testimonials, no SOC 2 / uptime certification claims, no published pricing table, no live backend API in `apps/web`.

## Product Principles

1. **Zero migration first, one-click deploy when wanted**: Meet teams where their production workloads already run, and support one-click multi-provider stack provisioning straight from GitHub (planned DAG across databases, APIs, frontends, and DNS).
2. **Two-tier permission profiles (`Monitor` vs `Deploy`)**: Every provider connection uses either **Monitor** (scoped read telemetry, logs, release diffs, and spend) or **Deploy** (opted-in write scopes for provisioning, env wiring, and approval-gated rollbacks). Never default silently to broad admin scopes.
3. **Correlate before alerting**: Tie every error, latency spike, and cost anomaly back to a concrete release, config change, or job.
4. **Human authority & append-only auditability**: AI agents can inspect freely and propose changes, while mutating production passes through explicit permissions, approvals, and PostgreSQL trigger-guarded `audit.audit_events` rows (`BEFORE UPDATE/DELETE/TRUNCATE`).
5. **Operational clarity over marketing theater**: Show realistic operational workflows, exact permission policies, and honest sample/planned labels.

## Accessibility & Inclusion

- Target WCAG 2.1 AA contrast across all dark surfaces (body text ≥ 4.5:1, large display text ≥ 3:1).
- Full keyboard navigation across header links, interactive control-plane tabs/approval gates, and waitlist modal (including Escape-to-close and visible focus rings).
- Respect `prefers-reduced-motion` across all transitions.
