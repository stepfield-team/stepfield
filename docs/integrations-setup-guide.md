# Stepfield Provider Integrations Setup Guide

Complete step-by-step reference for registering OAuth Apps / GitHub Apps, setting exact callback URLs, permissions, checkboxes, and filling `.env.local` / production secrets for all **17 Stepfield providers**.

> **Account rule:** Register every developer/OAuth app under a **company/team email** (`integrations@stepfield.dev` or `ops@stepfield.dev`) stored in a shared password manager with 2FA—never a personal Gmail. Add a second admin on GitHub, Google Cloud, and Cloudflare.
>
> **Brand icon to upload everywhere:** `public/brand/stepfield-icon-dark-512.png` (or `stepfield-icon-dark-1024.png` / `stepfield-icon-light-1024.png` if a portal requires a light background).
>
> **Callback URL pattern (always separate from Better Auth login callbacks):**
> - **Local:** `http://localhost:4200/api/v1/connections/oauth/<provider>/callback`
> - **Production:** `https://api.stepfield.dev/api/v1/connections/oauth/<provider>/callback`

---

## How `Monitor` vs `Deploy` Permissions Work With Only ONE App

Providers handle permission scoping differently, so Stepfield separates **Monitor (read-only)** vs **Deploy (read & write)** in three ways:

| Provider type | Providers | How Monitor vs Deploy is enforced |
|---|---|---|
| **1. Token down-scoping (GitHub App)** | `github` | Register **one** GitHub App with the **Deploy** superset permissions. When Stepfield mints a 1-hour installation access token (`POST /app/installations/{id}/access_tokens`), GitHub accepts a `permissions` JSON body that **strictly down-scopes** Monitor tokens to read-only. *(If you want even the GitHub install screen itself to show read-only for Monitor users, create two apps later: `stepfield-monitor` and `stepfield-deploy`.)* |
| **2. Per-request OAuth scopes** | `cloudflare_dns`, `sentry`, `posthog`, `google_analytics` | One OAuth app is enough. Stepfield sends different `scope=` parameters at `/authorize` time based on the user's chosen profile (already implemented in `packages/connectors/src/oauth.ts`). |
| **3. Coarse OAuth (no scope param)** | `vercel`, `netlify`, `railway`, `supabase`, `resend` | The provider grants broad/user-level permissions on OAuth. Stepfield enforces **Monitor** read-only strictly inside the API policy & Approval Queue (and lets users connect a scoped personal/workspace token instead if they require provider-side read-only enforcement). |

> **Local vs Production tip:** GitHub Apps only allow **one Setup URL** and **one Webhook URL** per app. Create **two** GitHub Apps: `Stepfield Dev` (pointing to `http://localhost:4200`) and `Stepfield` (pointing to `https://api.stepfield.dev`). Other OAuth providers let you list multiple redirect URIs on one app.

---

## Part 1 — Social Sign-In (Login Only — Keep Separate!)

Do **not** reuse login OAuth apps for provider integrations.

### GitHub Login (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`)
- Portal: https://github.com/settings/developers → **OAuth Apps** → **New OAuth App**
- **Application name:** `Stepfield Login`
- **Homepage URL:** `https://stepfield.dev`
- **Authorization callback URL:**
  - Local: `http://localhost:4200/api/auth/callback/github`
  - Prod: `https://auth.stepfield.dev/api/auth/callback/github`
- **Enable Device Flow:** Unchecked

### Google Login (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)
- Portal: https://console.cloud.google.com/apis/credentials → **Create Credentials → OAuth client ID → Web application**
- **Name:** `Stepfield Login`
- **Authorized JavaScript origins:** `http://localhost:3001`, `http://localhost:4200`, `https://console.stepfield.dev`, `https://auth.stepfield.dev`
- **Authorized redirect URIs:**
  - Local: `http://localhost:4200/api/auth/callback/google`
  - Prod: `https://auth.stepfield.dev/api/auth/callback/google`
- **Scopes on Consent Screen:** Only `openid`, `email`, `profile` (no Analytics scopes here!).

---

## Part 2 — Provider Integrations (10 OAuth / App-Capable Providers)

### 1. GitHub App (`github`)
Portal: **GitHub org (`stepfield-team`) → Settings → Developer settings → GitHub Apps → New GitHub App**

#### Basic info
- **GitHub App name:** `Stepfield` *(or `Stepfield Dev` for localhost)*
- **Description:** `Follow the release. Correlate deploys, logs, and commit SHAs with policy-gated approvals.`
- **Homepage URL:** `https://stepfield.dev`

#### Identifying and authorizing users
- **Redirect URI:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/github/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/github/callback`
- **Allow wildcard matching:** **Unchecked**
- **Expire user authorization tokens:** **Checked** *(provides refresh tokens)*
- **Request user authorization (OAuth) during installation:** **Checked** *(recommended so user identity is verified during install)*
- **Enable Device Flow:** **Unchecked**

#### Post installation
- **Setup URL (optional):** *(REQUIRED for Stepfield to receive `?installation_id=...&state=...`!)*
  - Local: `http://localhost:4200/api/v1/connections/oauth/github/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/github/callback`
- **Redirect on update:** **Checked** *(so repo-access updates redirect back to Stepfield instead of leaving users on GitHub's "Updated" banner)*

> **Multi-workspace note:** Always configure `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` below alongside the App ID, slug, and private key. Stepfield starts GitHub connects via GitHub App user authorization (`GET /user/installations`) so existing installations always return a callback with `state`, cleanly detect accounts already linked to another workspace, and show an installation picker when a user belongs to multiple GitHub accounts/orgs.

#### Webhook
- **Active:**
  - Prod: **Checked**
  - Local: **Unchecked** *(until using a tunnel such as `cloudflared` or `smee.io`)*
- **Webhook URL:** `https://api.stepfield.dev/api/v1/webhooks/github` *(app-level receiver)*
- **Secret:** Generate with `openssl rand -hex 32` and store in `GITHUB_APP_WEBHOOK_SECRET`

#### Repository permissions
Set **only** these; leave every other row at **No access**:

| Permission | Single combined app (recommended) | Monitor-only app (optional) | Why |
|---|---|---|---|
| **Actions** | **Read and write** | Read-only | Inspect workflow runs/logs; trigger reruns on Deploy |
| **Checks** | **Read-only** | Read-only | Read CI check status tied to commits |
| **Commit statuses** | **Read-only** | Read-only | Read commit status checks |
| **Contents** | **Read and write** | Read-only | Read `package.json`/config tree for stack detection; push revert branches on Deploy |
| **Deployments** | **Read and write** | Read-only | Read deployment statuses; create deployment records on Deploy |
| **Environments** | **Read-only** | Read-only | Read environment names & protection rules |
| **Metadata** | **Read-only** *(mandatory)* | Read-only | List repos and basic metadata |
| **Pull requests** | **Read and write** | Read-only | Correlate PR diffs; open rollback PRs on Deploy |

Leave **Administration**, **Secrets**, **Variables**, **Webhooks**, **Workflows**, **Packages**, **Codespaces**, **Dependabot**, **Secret scanning**, **Issues**, etc. at **No access**.

#### Organization permissions
Leave **all** at **No access**.

#### Account permissions
Leave **all** at **No access** *(or set **Email addresses: Read-only** only if you later read user emails from the OAuth token)*.

#### Enterprise permissions
Leave **all** at **No access**.

#### Subscribe to events
Once the Repository permissions above are selected, check:
- `Push`
- `Pull request`
- `Deployment`
- `Deployment status`
- `Check run`
- `Check suite`
- `Workflow run`
- `Release`

*(Leave `Installation target`, `Meta`, and `Security advisory` unchecked unless you need them later.)*

#### Where can this GitHub App be installed?
- Select **Any account** *(required so customers can install Stepfield on their own GitHub accounts/orgs)*.
- Use **Only on this account** only while doing private internal testing.

#### After clicking Create GitHub App
1. Upload logo: `public/brand/stepfield-icon-dark-512.png`
2. Copy **App ID** → `GITHUB_APP_ID`
3. Copy **slug** from `https://github.com/apps/<slug>` → `GITHUB_APP_SLUG`
4. Click **Generate a private key** → convert `.pem` newlines to `\n` in one quoted line → `GITHUB_APP_PRIVATE_KEY`
5. *(Optional)* Copy **Client ID** → `GITHUB_APP_CLIENT_ID`, generate a secret → `GITHUB_APP_CLIENT_SECRET`
6. Save your webhook secret → `GITHUB_APP_WEBHOOK_SECRET`

---

### 2. Vercel Integration OAuth (`vercel`)
- Portal: https://vercel.com/dashboard/integrations/console → **Create Integration**
- **Name:** `Stepfield`
- **Slug:** e.g. `stepfield` → `VERCEL_INTEGRATION_SLUG`
- **Redirect URL:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/vercel/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/vercel/callback`
- **Permissions / Scopes:**
  - **Projects:** Read (Read & Write for Deploy/rollback)
  - **Deployments:** Read (Read & Write for rollbacks & triggers)
  - **Logs:** Read
  - **Environment Variables:** Read (Write only if enabling one-click deploy env wiring)
  - **Web Analytics:** Read (covers analytics inside Vercel — no separate integration needed!)
- **Env keys:** `VERCEL_INTEGRATION_SLUG`, `VERCEL_OAUTH_CLIENT_ID`, `VERCEL_OAUTH_CLIENT_SECRET`
- **Note:** Marketplace apps undergo Vercel review before public install by external teams. Until approved, users can connect with a Vercel personal/team token right away.

---

### 3. Cloudflare OAuth 2.0 + PKCE — DNS Only (`cloudflare_dns`)
- Portal: Cloudflare Dashboard → **Manage Account → OAuth Apps** (self-managed OAuth 2.0 app)
- **App name:** `Stepfield DNS`
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/cloudflare_dns/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/cloudflare_dns/callback`
- **Allowed scopes (strictly DNS-only — never Workers, R2, Pages, or Billing):**
  - `zone.read`
  - `dns.read`
  - `dns.write` *(requested only when user selects Deploy profile)*
- **Env keys:** `CLOUDFLARE_OAUTH_CLIENT_ID`, `CLOUDFLARE_OAUTH_CLIENT_SECRET`
- **Note:** Public visibility to external Cloudflare users requires domain verification. Token fallback (custom DNS-only API token) works immediately.

---

### 4. Railway OAuth 2.0 + PKCE (`railway`)
- Portal: https://railway.com/account/developers → **OAuth Apps → Create App**
- **Name:** `Stepfield`
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/railway/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/railway/callback`
- **Scopes requested by Stepfield:** `openid email profile offline_access workspace:viewer project:viewer` *(upgrades to `workspace:member project:member` on Deploy profile)*
- **Env keys:** `RAILWAY_OAUTH_CLIENT_ID`, `RAILWAY_OAUTH_CLIENT_SECRET`

---

### 5. Netlify OAuth 2.0 (`netlify`)
- Portal: https://app.netlify.com/user/applications → **OAuth → New OAuth app**
- **Name:** `Stepfield`
- **Redirect URI:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/netlify/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/netlify/callback`
- **Env keys:** `NETLIFY_OAUTH_CLIENT_ID`, `NETLIFY_OAUTH_CLIENT_SECRET`
- **Note:** Netlify OAuth has no granular scope parameter (mirrors the authorizing user's permissions). Stepfield enforces Monitor read-only inside its own policy layer.

---

### 6. Supabase Management API OAuth 2.1 + PKCE (`supabase`)
- Portal: https://supabase.com/dashboard/org/_/apps → **OAuth Apps → Add application**
- **Name:** `Stepfield`
- **Website:** `https://stepfield.dev`
- **Authorization callback URL(s):**
  - Local: `http://localhost:4200/api/v1/connections/oauth/supabase/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/supabase/callback`
- **Required scopes in Supabase Dashboard:** `organizations:read`, `projects:read` *(plus write scopes only if enabling Deploy)*
- **Env keys:** `SUPABASE_OAUTH_CLIENT_ID`, `SUPABASE_OAUTH_CLIENT_SECRET`

---

### 7. Sentry Public Integration OAuth 2.0 + PKCE (`sentry`)
- Portal: https://sentry.io/settings/account/api/applications/ → **Create New Application**
- **Name:** `Stepfield`
- **Homepage URL:** `https://stepfield.dev`
- **Authorized Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/sentry/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/sentry/callback`
- **Authorized Scopes:** `org:read`, `project:read`, `project:write` *(only requested on Deploy)*, `event:read`
- **Env keys:** `SENTRY_OAUTH_CLIENT_ID`, `SENTRY_OAUTH_CLIENT_SECRET`, `SENTRY_OAUTH_BASE_URL` (default `https://sentry.io`; EU `https://de.sentry.io`)

---

### 8. PostHog OAuth 2.0 + PKCE (`posthog`)
- Portal: https://us.posthog.com/settings/organization-integrations → **OAuth Applications → Register**
- **Name:** `Stepfield`
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/posthog/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/posthog/callback`
- **Client type:** Confidential (if you keep a secret) or Public (PKCE only)
- **Scopes:** `organization:read`, `project:read`, `query:read`, `event_definition:read`
- **Env keys:** `POSTHOG_OAUTH_CLIENT_ID`, `POSTHOG_OAUTH_CLIENT_SECRET` (optional), `POSTHOG_OAUTH_BASE_URL` (default `https://oauth.posthog.com` for region-agnostic US+EU routing)

---

### 9. Google Analytics GA4 OAuth 2.0 (`google_analytics`)
- Portal: https://console.cloud.google.com/
1. **APIs & Services → Library**: enable **Google Analytics Admin API** and **Google Analytics Data API**.
2. **OAuth consent screen** (dedicated or same project): add scope `https://www.googleapis.com/auth/analytics.readonly` *(sensitive scope — requires Google verification before external users see no warning; add test users during dev)*.
3. **Credentials → Create Credentials → OAuth client ID → Web application**:
   - **Name:** `Stepfield Analytics`
   - **Authorized redirect URIs:**
     - Local: `http://localhost:4200/api/v1/connections/oauth/google_analytics/callback`
     - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/google_analytics/callback`
- **Env keys:** `GOOGLE_ANALYTICS_OAUTH_CLIENT_ID`, `GOOGLE_ANALYTICS_OAUTH_CLIENT_SECRET`
- **Note:** Stepfield passes `access_type=offline&prompt=consent` automatically so Google issues a refresh token.

---

### 10. Resend OAuth 2.1 + PKCE (`resend`)
- Portal: https://resend.com/settings/oauth → **Create OAuth Application**
- **Name:** `Stepfield`
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/resend/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/resend/callback`
- **Scopes:** `full_access` *(Resend OAuth currently supports `emails:send` and `full_access` only — there is no `domains:read`-only OAuth scope yet)*
- **Env keys:** `RESEND_OAUTH_CLIENT_ID`, `RESEND_OAUTH_CLIENT_SECRET` (optional for PKCE/CIMD)

---

## Part 3 — Token / API-Key-Only Providers (Zero Server Env Vars Required!)

These 7 providers do **not** offer public self-serve third-party OAuth 2.0 for customers, so there is **nothing** to create in their developer portals and **no env vars** to add to `.env.local`. Users connect them directly inside **Connections**:

| Provider | What the user enters | Portal to generate key |
|---|---|---|
| **Render** | API key (`rnd_...`) | https://dashboard.render.com/u/settings#api-keys (use custom read scopes for Monitor; `Services: Read & write` for Deploy) |
| **Fly.io** | Macaroon token (`FlyV1 ...`) + optional org slug (`personal`) | `fly tokens org` or `fly tokens deploy -a <app>` (docs: https://fly.io/docs/security/tokens/) |
| **Neon** | API key (`napi_...`) + optional org ID | https://console.neon.tech/app/settings/api-keys *(Partner OAuth at `oauth2.neon.tech` is approved-partners only)* |
| **Upstash** | **Account email + Developer API key** (HTTP Basic Auth) | https://console.upstash.com/account/api *(native accounts only)* |
| **Inngest** | API key (`sk-inn-api-...`) or Signing key (`signkey-...`) | https://app.inngest.com/settings/api-keys |
| **Trigger.dev** | Environment key (`tr_prod_sk_...`) or PAT (`tr_pat_...`) + Project Ref | https://cloud.trigger.dev/ |
| **Better Stack** | Team-scoped API token + optional Team ID | https://uptime.betterstack.com/team/current/api-tokens |

---

## Quick Verification Checklist

1. Fill in whichever OAuth/App keys you have in `.env.local` (start with `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`).
2. Restart the API server (`pnpm.cmd dev:api`).
3. Verify live status via `GET http://localhost:4200/api/v1/connections/oauth-status` (returns `true` for every configured provider).
4. In the Console → **Connections**, each configured provider's **Connect {Name}** button unlocks automatically.
