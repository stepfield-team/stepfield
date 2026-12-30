<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./public/brand/stepfield-mark-white.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./public/brand/stepfield-mark-dark.svg" />
  <img src="./public/brand/stepfield-icon-dark-256.png" alt="Stepfield" width="56" height="56" />
</picture>

# Stepfield

**Follow the release.**

A strictly read-only production intelligence, live topology, and unified analytics control plane across Vercel, Render, Railway, Fly.io, Netlify, Cloudflare DNS, GitHub, databases, background jobs, and observability—plus read-only Remote MCP for Claude Code, Codex, and Cursor.

[![Website](https://img.shields.io/badge/site-stepfield.dev-0a0a09?style=flat-square&labelColor=1d1d1b)](https://stepfield.dev)
[![Console](https://img.shields.io/badge/console-console.stepfield.dev-0a0a09?style=flat-square&labelColor=1d1d1b)](https://console.stepfield.dev)
[![API](https://img.shields.io/badge/MCP-api.stepfield.dev%2Fmcp-ff7d42?style=flat-square&labelColor=1d1d1b)](https://api.stepfield.dev/mcp)
[![Node](https://img.shields.io/badge/node-22%2B-0a0a09?style=flat-square&labelColor=1d1d1b)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-12-0a0a09?style=flat-square&labelColor=1d1d1b)](https://pnpm.io)

[Overview](#overview) · [Screenshots](#screenshots) · [Integrations](#integrations) · [Architecture](#architecture) · [Quick Start](#quick-start) · [Security](#security) · [Docs](#documentation)

</div>

<br />

<p align="center">
  <img src="./docs/assets/hero.png" alt="Stepfield hero and live production topology console" width="100%" />
</p>

---

## Overview

Modern apps rarely live in one PaaS. Teams ship frontends on **Vercel**, APIs on **Render** or **Railway**, Postgres on **Supabase** or **Neon**, Redis on **Upstash**, background jobs on **Inngest** or **Trigger.dev**, DNS on **Cloudflare**, and errors on **Sentry**.

Stepfield sits directly above the providers you already run—**100% read-only, zero migration, zero write permissions, and zero environment-variable reads**:

- **Live Infra Board:** Sync already-deployed apps, APIs, databases, caches, queues, and DNS zones from your connected accounts and map them visually per project with live SSE log streaming.
- **Unified & project-wise analytics + AI insights:** Combine deployments, PostHog/GA4 traffic, Sentry errors, Better Stack uptime, Resend delivery, and provider spend across all active projects—or isolate them to a single project.
- **Read-only Remote MCP:** Connect **Claude Code**, **OpenAI Codex**, and **Cursor** over OAuth 2.1 + CIMD to `https://api.stepfield.dev/mcp`. Exposes strictly 6 read-only analytical tools with zero write endpoints and zero raw provider keys.
- **Append-only audit trail:** Every sync, board mapping change, and MCP query writes to PostgreSQL trigger-guarded `audit.audit_events` rows (`BEFORE UPDATE / DELETE / TRUNCATE` blocked at the database layer).

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/platform.png" alt="Stepfield Platform overview" />
      <p align="center"><sub><strong>Platform</strong> — Live topology, redacted logs, unified analytics, and read-only MCP.</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/integrations.png" alt="Stepfield Integrations directory" />
      <p align="center"><sub><strong>Integrations</strong> — 17 strictly read-only connectors with minimal scopes.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="./docs/assets/mcp.png" alt="Stepfield Remote MCP layer" />
      <p align="center"><sub><strong>Remote MCP</strong> — Strictly read-only analytical tools for Claude Code, Codex, and Cursor.</sub></p>
    </td>
  </tr>
</table>

---

## Integrations

Stepfield ships **17 strictly read-only connectors** with a unified OAuth 2.0 / PKCE / GitHub App engine and AES-256-GCM encrypted token vault.

| Category | Providers | Auth | Minimal Read-Only Scopes |
|---|---|---|---|
| **Source control** | GitHub | GitHub App / Fine-grained PAT | `Metadata: Read-only`, `Deployments: Read-only`, `Actions: Read-only` (no `Contents` access) |
| **Hosting** | Vercel, Railway, Netlify | OAuth 2.0 / Token | Projects, deployments, and logs read-only (no env-var reads) |
| **Hosting (token)** | Render, Fly.io | Read-Only API Key / Token | Custom read-only Render key / `fly tokens org --read-only` |
| **DNS** | Cloudflare DNS | OAuth 2.0 + PKCE / DNS Token | Strictly `zone.read` + `dns.read` — never DNS writes, Workers, R2, or Billing |
| **Databases & cache** | Supabase, Neon, Upstash | OAuth 2.1 / API Key / Basic Auth | Project/database metadata, metrics & spend read-only |
| **Background jobs** | Inngest, Trigger.dev | Read-Only API Key / PAT | Correlates run failures to active deployments |
| **Observability** | Sentry, Better Stack | OAuth 2.0 + PKCE / Team Token | `org:read`, `project:read`, `event:read` / Uptime & incidents read |
| **Analytics** | PostHog, Google Analytics | OAuth 2.0 + PKCE | Read-only query scopes & GA4 `analytics.readonly` |
| **Email** | Resend | OAuth 2.1 + PKCE / API Key | Read-only domain & email delivery health (`GET` only) |

> Full registration steps, exact redirect URIs, checkboxes, and minimal permissions for every provider live in [`docs/integrations-setup-guide.md`](./docs/integrations-setup-guide.md).

---

## Architecture

```mermaid
flowchart LR
  Web["apps/web<br/>stepfield.dev (Next.js 16)"]
  Console["apps/app<br/>console.stepfield.dev (TanStack Start)"]
  Agents["AI Agents<br/>Claude Code · Codex · Cursor"]

  subgraph API["apps/api (Hono v5)"]
    Auth["Better Auth 1.7<br/>auth.stepfield.dev"]
    CP["Read-Only Control Plane<br/>/api/v1/*"]
    MCP["Read-Only Remote MCP<br/>/mcp (OAuth 2.1 + CIMD)"]
    OAuth["Provider OAuth &<br/>Refresh Engine"]
  end

  subgraph Data["State & Vault"]
    PG[("PostgreSQL<br/>auth · public · audit")]
    Redis[("Redis<br/>Sessions · Rate Limits ·<br/>Revocation Epochs · OAuth State")]
  end

  Providers["17 Cloud Providers<br/>(Read-Only · AES-256-GCM Vault)"]

  Console -->|HTTPS + Cookies| Auth
  Console -->|HTTPS + Org Context| CP
  Agents -->|OAuth 2.1 JWT| MCP
  Auth --> PG
  Auth --> Redis
  CP --> PG
  CP --> Redis
  MCP --> PG
  MCP --> Redis
  CP --> OAuth
  OAuth -->|Read-Only GET/GraphQL| Providers
```

### Monorepo Layout

| Path | Package | Description |
|---|---|---|
| `apps/web` | `web` | Public marketing, integrations, MCP, pricing, changelog, and contact site (`stepfield.dev`). Strictly zero auth, DB, or API routes. |
| `apps/app` | `@stepfield/app` | Strictly read-only product console (`console.stepfield.dev`) built with TanStack Start, Vite 8, Nitro, and Dark / Light / System themes. |
| `apps/api` | `@stepfield/api` | Hono v5 control plane (`api.stepfield.dev`), Better Auth issuer (`auth.stepfield.dev`), Inngest v4 sync jobs, Resend email templates, and Read-Only Remote MCP server. |
| `apps/agent` | `@stepfield/agent` | Optional Docker host collector with PostgreSQL and Redis observers. |
| `packages/telemetry` | `@stepfield/telemetry` | Provider and push ingestion, log parsing, metrics, traces and spike detection. |
| `packages/ui` | `@stepfield/ui` | Shared Radix UI + CVA primitives, ReactBits SwipeToast, and design tokens (`tokens.css`). |
| `packages/icons` | `@stepfield/icons` | Shared rounded icon components. |
| `packages/db` | `@stepfield/db` | Drizzle ORM (`pg`) client, single-identity `./operators`, and `auth` / `public` / `audit` schemas. |
| `packages/auth` | `@stepfield/auth` | Better Auth `1.7.31` config with org RBAC, passkeys, 2FA, org API keys, Read-Only Remote MCP OAuth 2.1 + CIMD, and Redis revocation epochs. |
| `packages/crypto` | `@stepfield/crypto` | AES-256-GCM envelope encryption, AAD binding, KEK rotation ring, and secret redaction. |
| `packages/contracts` | `@stepfield/contracts` | Shared Zod v4 schemas (`./board`, analytics, billing, operations, governance) across API, Console, and MCP. |
| `packages/connectors` | `@stepfield/connectors` | All 17 strictly read-only provider adapters, `ConnectManifest` registry, and OAuth 2.0 / PKCE / GitHub App engine. |

---

## Quick Start

### Prerequisites
- **Node.js** `22+`
- **pnpm** `12+` (never use `npm` or `yarn`)
- **Docker** (for local PostgreSQL and Redis)

### Local Setup

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Generate .env.local with fresh BETTER_AUTH_SECRET and STEPFIELD_KEK_BASE64
pnpm setup:local

# 3. Start local PostgreSQL & Redis containers
pnpm dev:infra

# 4. Run database migrations
pnpm db:migrate

# 5. Start web, console, and API in development mode
pnpm dev
```

| Service | Local URL |
|---|---|
| Marketing site (`apps/web`) | `http://localhost:3000` |
| Product console (`apps/app`) | `http://localhost:3001` |
| Control Plane & Auth API (`apps/api`) | `http://localhost:4200` |
| Remote MCP endpoint | `http://localhost:4200/mcp` |
| OpenAPI spec | `http://localhost:4200/api/v1/openapi.json` |

### Useful Scripts

```bash
pnpm dev:web          # Run apps/web only
pnpm dev:app          # Run apps/app only
pnpm dev:api          # Run apps/api only
pnpm typecheck        # Typecheck all 10 workspace packages
pnpm test             # Run unit tests (auth, crypto, connectors, migrations, email)
pnpm build            # Build all apps via Turborepo
pnpm dev:infra:down   # Stop local Docker containers
```

*(On Windows PowerShell 5.1, invoke `pnpm.cmd` for reliable exit codes.)*

---

## Security

- **Strictly read-only:** Zero write endpoints, zero environment-variable reads, zero GitHub `Contents` access, and zero destructive MCP tools.
- **Envelope-encrypted vault:** Every provider credential (tokens, refresh tokens, GitHub App installation IDs, webhook secrets) is encrypted with a per-row data key wrapped by `STEPFIELD_KEK_BASE64` using AES-256-GCM bound to `{organizationId, provider, externalAccountId}` AAD.
- **No raw secrets in clients:** Credentials stay strictly on `apps/api` and are never returned to browsers or MCP coding agents.
- **Instant MCP revocation:** Per-user, per-membership, and per-organization Redis revocation epochs invalidate short-lived OAuth 2.1 JWTs immediately on member removal or role downgrade.
- **Atomic OAuth state:** All provider OAuth callbacks consume single-use Redis state (`GETDEL`, 10-minute TTL) with `S256` PKCE challenges.
- **Append-only audit log:** `audit.audit_events` blocks `UPDATE`, `DELETE`, and `TRUNCATE` at the PostgreSQL trigger level.

---

## Documentation

- [`PRODUCT.md`](./PRODUCT.md) — Product positioning, capabilities, and principles
- [`DESIGN.md`](./DESIGN.md) — Visual tokens, layout rhythm, and console density rules
- [Service monitoring](./docs/monitoring.md) covers ingest keys, the Docker agent, OpenTelemetry, Remote Write, drains, alerts and the worker.
- [Project context](./docs/project-context.md) maps the workspace and deployment flow.
- [`AGENTS.md`](./AGENTS.md) — Monorepo engineering conventions and hard boundaries
- [`docs/integrations-setup-guide.md`](./docs/integrations-setup-guide.md) — Step-by-step minimal read-only setup for all 17 providers and login OAuth apps
- Brand kit assets live in [`public/brand/`](./public/brand/) (`node scripts/generate-brand-assets.mjs` regenerates all PNGs, ICOs, Apple touch icons, and SVGs)

---

<div align="center">
  <sub>Built by <a href="https://stepfield.dev">Stepfield</a> &middot; Questions: <a href="mailto:support@stepfield.dev">support@stepfield.dev</a></sub>
</div>
