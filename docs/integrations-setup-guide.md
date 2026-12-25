# Stepfield Provider Integrations Setup Guide (Strictly Read-Only)

Complete step-by-step reference for configuring **minimal read-only** OAuth Apps / GitHub Apps, callback URLs, permissions, and environment variables for all **17 Stepfield providers**.

> **Core security guarantee:** Stepfield is **100% read-only**. Never grant write access, never grant environment-variable read access, and never grant GitHub `Contents` access.
>
> **Account rule:** Register every developer/OAuth app under a **company/team email** (`integrations@stepfield.dev` or `ops@stepfield.dev`) stored in a shared password manager with 2FA.
>
> **Brand icon to upload everywhere:** `public/brand/stepfield-icon-dark-512.png` (or `stepfield-icon-dark-1024.png` / `stepfield-icon-light-1024.png`).
>
> **Callback URL pattern (always separate from Better Auth login callbacks):**
> - **Local:** `http://localhost:4200/api/v1/connections/oauth/<provider>/callback`
> - **Production:** `https://api.stepfield.dev/api/v1/connections/oauth/<provider>/callback`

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
- **Scopes on Consent Screen:** Only `openid`, `email`, `profile`.

---

## Part 2 — Provider Integrations (10 OAuth / App-Capable Providers)

### 1. GitHub App (`github`)
Portal: **GitHub org (`stepfield-team`) → Settings → Developer settings → GitHub Apps → New GitHub App**

#### Basic info
- **GitHub App name:** `Stepfield` *(or `Stepfield Dev` for localhost)*
- **Description:** `Follow the release. Strictly read-only production topology, deployment tracking, and unified analytics.`
- **Homepage URL:** `https://stepfield.dev`

#### Identifying and authorizing users
- **Callback URL:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/github/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/github/callback`
- **Expire user authorization tokens:** **Checked**
- **Request user authorization (OAuth) during installation:** **Checked**
- **Enable Device Flow:** **Unchecked**

#### Post installation
- **Setup URL:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/github/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/github/callback`
- **Redirect on update:** **Checked**

#### Webhook
- **Active:** Checked in Prod, Unchecked locally unless tunneled
- **Webhook URL:** `https://api.stepfield.dev/api/v1/webhooks/github`
- **Secret:** `GITHUB_APP_WEBHOOK_SECRET`

#### Repository permissions (Minimal Read-Only — ZERO `Contents` Access!)
Set **ONLY** these 3 permissions; set every single other row to **No access**:

| Permission | Setting | Why |
|---|---|---|
| **Metadata** | **Read-only** *(mandatory)* | List accessible repositories, default branches, and basic repo info |
| **Deployments** | **Read-only** | Track GitHub Deployment statuses for repositories linked to projects |
| **Actions** | **Read-only** | Read workflow run status & build outcomes correlated with releases |

Set **No access** on: **Contents**, **Pull requests**, **Checks**, **Commit statuses**, **Environments**, **Secrets**, **Variables**, **Administration**, **Webhooks**, **Workflows**, **Issues**, **Packages**, **Codespaces**, **Dependabot**, **Secret scanning**.

#### Organization / Account / Enterprise permissions
- Set **ALL** to **No access**.

#### Subscribe to events
Check only:
- `Deployment`
- `Deployment status`
- `Workflow run`

#### Where can this GitHub App be installed?
- Select **Any account**.

#### Env keys
`GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_WEBHOOK_SECRET`

---

### 2. Vercel Integration (`vercel`)
- Portal: https://vercel.com/dashboard/integrations/console → **Edit Integration → Permissions**
- **Redirect URL:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/vercel/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/vercel/callback`
- **Minimal Read-Only Permissions:**
  - **Project:** **Read** *(disable Read & Write)*
  - **Deployment:** **Read** *(disable Read & Write)*
  - **Logs:** **Read**
  - **Team / User:** **Read**
  - **Web Analytics:** **Read** *(if available in your integration console)*
- **Disable / Turn OFF:**
  - **Project Environment Variables** → **Off / None**
  - **Domains** → **Off / None** (or Read-only if viewing custom domains)
  - **Integration Configuration / Billing / Checks write** → **Off / None**
- **Env keys:** `VERCEL_INTEGRATION_SLUG`, `VERCEL_OAUTH_CLIENT_ID`, `VERCEL_OAUTH_CLIENT_SECRET`

---

### 3. Cloudflare OAuth 2.0 + PKCE — DNS Read-Only (`cloudflare_dns`)
- Portal: Cloudflare Dashboard → **Manage Account → OAuth Apps**
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/cloudflare_dns/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/cloudflare_dns/callback`
- **Minimal Allowed Scopes:**
  - `zone.read`
  - `dns.read`
- **Remove / Do NOT enable:** `dns.write`, Workers, R2, Pages, Account Settings, Billing.
- **Token fallback:** Create a Custom API Token with strictly `Zone → Zone: Read` and `Zone → DNS: Read`.
- **Env keys:** `CLOUDFLARE_OAUTH_CLIENT_ID`, `CLOUDFLARE_OAUTH_CLIENT_SECRET`

---

### 4. Railway OAuth 2.0 + PKCE (`railway`)
- Portal: https://railway.com/account/developers → **OAuth Apps**
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/railway/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/railway/callback`
- **Scopes requested by Stepfield (strictly viewer):**
  `openid email profile offline_access workspace:viewer project:viewer`
- **Remove:** `workspace:member`, `project:member` (no write/variable mutations).
- **Env keys:** `RAILWAY_OAUTH_CLIENT_ID`, `RAILWAY_OAUTH_CLIENT_SECRET`

---

### 5. Netlify OAuth 2.0 (`netlify`)
- Portal: https://app.netlify.com/user/applications → **OAuth**
- **Redirect URI:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/netlify/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/netlify/callback`
- **Scopes:** Netlify OAuth has no scope picker; Stepfield strictly issues read-only `GET /sites` and `GET /deploys` requests only.
- **Env keys:** `NETLIFY_OAUTH_CLIENT_ID`, `NETLIFY_OAUTH_CLIENT_SECRET`

---

### 6. Supabase Management API OAuth 2.1 + PKCE (`supabase`)
- Portal: https://supabase.com/dashboard/org/_/apps → **OAuth Apps**
- **Callback URLs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/supabase/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/supabase/callback`
- **Minimal Permissions:** `organizations:read`, `projects:read` only *(turn OFF all write, database, secrets, and project-creation scopes)*.
- **Env keys:** `SUPABASE_OAUTH_CLIENT_ID`, `SUPABASE_OAUTH_CLIENT_SECRET`

---

### 7. Sentry OAuth 2.0 + PKCE (`sentry`)
- Portal: https://sentry.io/settings/account/api/applications/
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/sentry/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/sentry/callback`
- **Minimal Scopes:** `org:read`, `project:read`, `event:read` *(remove `project:write`, `team:write`, `member:write`)*.
- **Env keys:** `SENTRY_OAUTH_CLIENT_ID`, `SENTRY_OAUTH_CLIENT_SECRET`, `SENTRY_OAUTH_BASE_URL`

---

### 8. PostHog OAuth 2.0 + PKCE (`posthog`)
- Portal: https://us.posthog.com/settings/organization-integrations → **OAuth Applications**
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/posthog/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/posthog/callback`
- **Minimal Scopes:** `organization:read`, `project:read`, `query:read`, `event_definition:read`.
- **Env keys:** `POSTHOG_OAUTH_CLIENT_ID`, `POSTHOG_OAUTH_CLIENT_SECRET`, `POSTHOG_OAUTH_BASE_URL`

---

### 9. Google Analytics GA4 OAuth 2.0 (`google_analytics`)
- Portal: https://console.cloud.google.com/
- Enable **Google Analytics Admin API** and **Google Analytics Data API**.
- **Minimal Scope:** `https://www.googleapis.com/auth/analytics.readonly` *(with `access_type=offline&prompt=consent`)*.
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/google_analytics/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/google_analytics/callback`
- **Env keys:** `GOOGLE_ANALYTICS_OAUTH_CLIENT_ID`, `GOOGLE_ANALYTICS_OAUTH_CLIENT_SECRET`

---

### 10. Resend OAuth 2.1 + PKCE (`resend`)
- Portal: https://resend.com/settings/oauth
- **Redirect URIs:**
  - Local: `http://localhost:4200/api/v1/connections/oauth/resend/callback`
  - Prod: `https://api.stepfield.dev/api/v1/connections/oauth/resend/callback`
- **Scopes:** `full_access` *(Resend OAuth currently only offers `emails:send` and `full_access`; Stepfield strictly issues `GET /domains` and `GET /emails` read requests only — never sends emails through customer connections)*.
- **Env keys:** `RESEND_OAUTH_CLIENT_ID`, `RESEND_OAUTH_CLIENT_SECRET`

---

## Part 3 — Token-Only Providers (Minimal Read-Only Keys — Zero Server Env Vars!)

| Provider | Minimal Read-Only Token Setting | Portal |
|---|---|---|
| **Render** | Custom API key with **Read** only on `Services`, `Postgres`, `Key Value`, `Deploys`, `Logs` (**exclude** Environment Variables & Write) | https://dashboard.render.com/u/settings#api-keys |
| **Fly.io** | Read-only org token: `fly tokens org --read-only` | https://fly.io/docs/security/tokens/ |
| **Neon** | API key for read-only project discovery & consumption telemetry | https://console.neon.tech/app/settings/api-keys |
| **Upstash** | Account email + **Read-Only** Developer API key (HTTP Basic Auth) | https://console.upstash.com/account/api |
| **Inngest** | Read-only API key (`sk-inn-api-...`) or Signing key | https://app.inngest.com/settings/api-keys |
| **Trigger.dev** | Read-only environment key or PAT + Project Ref | https://cloud.trigger.dev/ |
| **Better Stack** | Team-scoped Uptime/Incidents read API token | https://uptime.betterstack.com/team/current/api-tokens |
