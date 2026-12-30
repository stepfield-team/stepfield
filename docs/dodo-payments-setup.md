# Dodo Payments Billing Setup Guide

Stepfield uses **[Dodo Payments](https://dodopayments.com)** as its **Merchant of Record (MoR)** for self-serve Pro and Team subscriptions. Because Dodo Payments acts as reseller, it handles global cards, **UPI / RuPay**, currency conversion, and automated GST/VAT/sales-tax invoices without requiring a US LLC.

---

## 1. Architecture & Upgrade Flow

```text
Console (BillingPanel)                 Control Plane API (Hono)              Dodo Payments
──────────────────────                 ────────────────────────              ─────────────
Click "Upgrade to Pro" ──────────────► POST /api/v1/billing/checkout ──────► checkoutSessions.create()
                                       (owner/admin RBAC + org metadata)            │
Redirect to hosted Dodo checkout ◄────────────────────────────────────────── checkout_url
                                                                                    │
Buyer pays (Card / UPI / RuPay) ────────────────────────────────────────────► Hosted Checkout
                                                                                    │
Return URL (?checkout=success&...) ──► POST /api/v1/billing/verify ────────► retrievePayment/Subscription
                                       (verifies metadata.organization_id)          │
                                       Upserts organization_subscriptions           │
                                       + billing_invoices + audit_events            │
                                       + SSE "billing.updated"                      │
                                                                                    │
MagicUI Confetti Celebration Dialog ◄── { upgraded: true, summary }                 │
                                                                                    ▼
Real-time sync (renewals/refunds) ◄─── POST /api/v1/webhooks/dodo ◄───────── Standard Webhooks
                                       (HMAC verified + deduplicated)
```

Key design guarantees:
- **Zero cross-tenant leakage:** Every checkout embeds `metadata.organization_id`. Both `/api/v1/billing/verify` and `/api/v1/webhooks/dodo` verify tenant ownership before updating plans.
- **Role-based billing access:** Only workspace `owner` and `admin` session users can initiate checkouts, change plans, open the customer portal, or cancel/resume subscriptions. `operator`, `member`, `viewer`, and API key callers receive `403`.
- **Idempotent webhooks:** Standard Webhooks (`webhook-id`, `webhook-signature`, `webhook-timestamp`) are cryptographically verified via `dodopayments`'s `webhooks.unwrap()` against the raw request body and deduplicated in `public.billing_webhook_events`.
- **Upgrade celebration:** On confirmed upgrade (via return-URL reconciliation or in-place Pro → Team upgrade), `UpgradeCelebrationDialog` triggers MagicUI's `Confetti` (`@stepfield/ui/confetti`, built on `canvas-confetti`) in Stepfield's obsidian/ember/gold/emerald palette with automatic `prefers-reduced-motion` support.

---

## 2. Environment Variables

Set these in local `.env.local` (for `test_mode`) and in Coolify on **`stepfield-api`** (for `live_mode` or `test_mode`):

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `DODO_PAYMENTS_API_KEY` | Yes | — | Bearer API key from Dodo Payments Dashboard → **Developer → API Keys** |
| `DODO_PAYMENTS_WEBHOOK_KEY` | Yes | — | Signing secret (`whsec_...`) from Dodo Payments Dashboard → **Developer → Webhooks** |
| `DODO_PAYMENTS_ENVIRONMENT` | No | `test_mode` | `test_mode` for sandbox or `live_mode` for production charges |
| `DODO_PRODUCT_PRO_MONTHLY` | Yes | — | Dodo product ID (`pdt_...`) for **Pro Monthly** (\$19 / month) |
| `DODO_PRODUCT_PRO_ANNUAL` | Yes | — | Dodo product ID (`pdt_...`) for **Pro Annual** (\$180 / year, equivalent to \$15/mo) |
| `DODO_PRODUCT_TEAM_MONTHLY` | Yes | — | Dodo product ID (`pdt_...`) for **Team Monthly** (\$59 / month) |
| `DODO_PRODUCT_TEAM_ANNUAL` | Yes | — | Dodo product ID (`pdt_...`) for **Team Annual** (\$564 / year, equivalent to \$47/mo) |

> **Note:** Until `DODO_PAYMENTS_API_KEY` and product IDs are configured, the console gracefully disables paid checkout buttons with a clear `"Setup required"` status instead of throwing errors. Verify readiness anytime via `GET https://api.stepfield.dev/health` (`billingConfigured: true`, `billingEnvironment: "live_mode"`).

---

## 3. Dodo Payments Dashboard Configuration

### A. Create the 4 Subscription Products
In Dodo Payments Dashboard (repeat once in **Test Mode** and once in **Live Mode**):

| Product Name | Billing Type | Price | Interval | Env Var |
| :--- | :--- | :--- | :--- | :--- |
| Stepfield Pro (Monthly) | Subscription | \$19.00 USD | Every 1 Month | `DODO_PRODUCT_PRO_MONTHLY` |
| Stepfield Pro (Annual) | Subscription | \$180.00 USD | Every 1 Year | `DODO_PRODUCT_PRO_ANNUAL` |
| Stepfield Team (Monthly) | Subscription | \$59.00 USD | Every 1 Month | `DODO_PRODUCT_TEAM_MONTHLY` |
| Stepfield Team (Annual) | Subscription | \$564.00 USD | Every 1 Year | `DODO_PRODUCT_TEAM_ANNUAL` |

Recommended product settings:
- **Tax Category:** Software as a Service (SaaS).
- **Adaptive Pricing:** Enabled (allows Indian buyers to pay cleanly in INR/UPI while pricing stays anchored in USD).
- **On-Demand:** Off.

### B. Register the Webhook Endpoint
Go to **Developer → Webhooks → Add Endpoint**:
- **URL:** `https://api.stepfield.dev/api/v1/webhooks/dodo`
- **Subscribed Events:**
  - `subscription.active`
  - `subscription.renewed`
  - `subscription.plan_changed`
  - `subscription.updated`
  - `subscription.on_hold`
  - `subscription.past_due`
  - `subscription.paused`
  - `subscription.unpaused`
  - `subscription.failed`
  - `subscription.cancelled`
  - `subscription.expired`
  - `payment.succeeded`
  - `payment.failed`
  - `payment.processing`
  - `payment.cancelled`
  - `refund.succeeded`
- Copy the **Signing Secret (`whsec_...`)** into `DODO_PAYMENTS_WEBHOOK_KEY`.

### C. Enable Payment Link Plan Upgrades (Recommended)
Go to **Settings → Subscriptions → Collect Plan Change Payments by Payment Link** (`allow_plan_change_via_payment_link`) and turn it **ON**:
- When enabled, every upgrade (`Pro → Team`, `Monthly → Annual`) returns a native prorated Dodo **Payment Link** (`collect_via_payment_link: true`, `effective_at: "immediately"`, `on_payment_failure: "prevent_change"`, `cancel_older_payment_link: true`) so customers review the exact prorated amount and complete 3DS/UPI/card confirmation visually.
- **No silent auto-charges ever:** Stepfield never calls off-session auto-charge on upgrades. If the merchant toggle is still off, the API automatically falls back to a hosted `checkoutSessions.create()` carrying `metadata.replaces_subscription_id` and cancels the replaced subscription once the new one activates.

### D. Customer Portal & Brand Settings
- Enable the **Customer Portal** so owners/admins can update payment methods, download GST/VAT invoices, and manage billing addresses.
- Set support/billing email to `billing@stepfield.dev`.
- Add return domain `https://console.stepfield.dev` to allowed redirect domains if prompted.

---

## 4. Database Schema (Migrations `0013`, `0014` & `0015`)

Migrations [`packages/db/drizzle/0013_dodo_payments_billing.sql`](../packages/db/drizzle/0013_dodo_payments_billing.sql), [`packages/db/drizzle/0014_billing_scheduled_changes.sql`](../packages/db/drizzle/0014_billing_scheduled_changes.sql), and [`packages/db/drizzle/0015_billing_trials_and_refunds.sql`](../packages/db/drizzle/0015_billing_trials_and_refunds.sql) are strictly idempotent and auto-apply on API startup when `STEPFIELD_AUTO_MIGRATE=true`:

- **`public.organization_subscriptions`** (extended):
  - `billing_provider` (`"dodo"`), `dodo_customer_id`, `dodo_subscription_id`, `dodo_product_id`, `billing_cycle` (`"monthly" | "annual" | null`), `cancel_at_period_end`, `last_checkout_session_id`, `last_payment_id`.
  - `scheduled_plan`, `scheduled_billing_cycle`, `scheduled_product_id`, `scheduled_effective_at` (migration `0014`) for pending downgrades scheduled at `next_billing_date`.
  - `trial_ends_at`, `trial_used_at` (migration `0015`) for one-time 7-day free trial tracking on Pro and Team.
  - Legacy `stripe_customer_id` / `stripe_subscription_id` columns remain untouched for zero-downtime compatibility.
- **`public.billing_invoices`** (new):
  - Stores payment/invoice rows keyed by Dodo `payment_id` (`amount_cents`, `currency`, `status`, `plan`, `billing_cycle`, `invoice_url`, `paid_at`).
- **`public.billing_webhook_events`** (new):
  - Stores Standard Webhooks `webhook_id`, `event_type`, `organization_id`, `payload_hash`, `status`, `error_message`, `processed_at` for replay-safe deduplication.

---

## 5. API Endpoints & Plan Transition Rules

| Transition | Direction | Effective Timing | Billing Behavior |
| :--- | :--- | :--- | :--- |
| `Starter → Pro / Team` | Upgrade | Immediate (7-day trial if eligible) | Hosted Dodo Checkout Session (`subscription_data.trial_period_days: 7` on first-time workspaces; `0` otherwise) |
| `Pro → Team` (same or longer cycle) | Upgrade | Immediate (after payment) | Prorated Payment Link (`collect_via_payment_link: true`) with Hosted Checkout replacement fallback (`trial_period_days: 0`) — never off-session auto-charge |
| `Pro / Team Monthly → Annual` | Cycle upgrade | Immediate (after payment) | Prorated Payment Link with Hosted Checkout replacement fallback (`trial_period_days: 0`) |
| `Team → Pro` | Downgrade | `next_billing_date` | `proration_billing_mode: "full_immediately"` (required by Dodo with `effective_at: "next_billing_date"`), \$0 due today, full paid period honored |
| `Annual → Monthly` | Cycle downgrade | `next_billing_date` | `proration_billing_mode: "full_immediately"` (required by Dodo with `effective_at: "next_billing_date"`), \$0 due today, full paid period honored |

Public legal & policy page: **`https://stepfield.dev/refund`** (`apps/web/src/app/refund/page.tsx`).

| Method | Endpoint | Auth / Role | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/billing` | Org member (`project:read`) | Returns plan, status, trial state (`trialEligible`, `isTrialing`, `trialEndsAt`), `eligibleRefund`, scheduled change, entitlements, live usage meters, Dodo availability flags, and latest 20 invoices. |
| `POST` | `/api/v1/billing/checkout` | Session `owner` / `admin` | Creates a Dodo hosted checkout session (with 7-day trial for eligible first-time workspaces) and safe console `return_url` / `cancel_url`. |
| `POST` | `/api/v1/billing/verify` | Session `owner` / `admin` / member | Reconciles return-URL `subscription_id` / `payment_id` / `session_id` with tenant ownership check. |
| `POST` | `/api/v1/billing/preview-change` | Session `owner` / `admin` | Calls `subscriptions.previewChangePlan` to display live itemized proration, tax, credits, and effective date before checkout. |
| `POST` | `/api/v1/billing/change-plan` | Session `owner` / `admin` | Upgrades via mandatory visual hosted checkout (never auto-charges or optimistically upgrades) or schedules downgrades at `next_billing_date`. |
| `POST` | `/api/v1/billing/cancel-scheduled-change` | Session `owner` / `admin` | Calls `subscriptions.cancelChangePlan` and clears scheduled downgrade columns. |
| `POST` | `/api/v1/billing/portal` | Session `owner` / `admin` | Generates a short-lived Dodo Customer Portal link. |
| `POST` | `/api/v1/billing/cancel` | Session `owner` / `admin` | Sets `cancel_at_next_billing_date = true` so paid limits stay active through period end. |
| `POST` | `/api/v1/billing/cancel-and-refund` | Session `owner` / `admin` | Submits a full Dodo refund for the latest paid charge within 7 calendar days, cancels immediately, returns org to Starter, and emails owner confirmation. |
| `POST` | `/api/v1/billing/resume` | Session `owner` / `admin` | Clears scheduled cancellation so the subscription renews normally. |
| `POST` | `/api/v1/webhooks/dodo` | Standard Webhooks HMAC | Verifies signature on raw body, deduplicates, guards against superseded subscription events, tracks trial conversion & refunds, updates DB, writes audit event, emits SSE `billing.updated`, and sends owner billing email via Resend. |

---

## 6. Local Testing & Go-Live Checklist

### Local Test Mode
1. Create a Dodo Payments **Test Mode** API key and the 4 test products.
2. Add the 7 `DODO_*` variables to `.env.local` with `DODO_PAYMENTS_ENVIRONMENT="test_mode"`.
3. Optionally tunnel `http://localhost:4200/api/v1/webhooks/dodo` via Cloudflare Tunnel or `ngrok` and paste the URL into Dodo Test Mode Webhooks.
4. Run the API & Console (`pnpm.cmd dev`), open **Billing and usage → Plan**, click **Upgrade to Pro**, and complete checkout with a Dodo test card.
5. Confirm return-URL reconciliation triggers the **Welcome to Stepfield Pro** dialog with MagicUI confetti, unlocks 10 projects / 17 providers / 30-day retention, and populates **Latest invoices**.

### Production Go-Live
1. Complete Dodo Payments merchant KYC & payout bank verification.
2. Recreate the 4 products and the `/api/v1/webhooks/dodo` webhook inside **Live Mode**.
3. Set all 7 env vars in Coolify on `stepfield-api` with `DODO_PAYMENTS_ENVIRONMENT="live_mode"`.
4. Confirm `GET https://api.stepfield.dev/health` reports `"billingConfigured": true, "billingEnvironment": "live_mode"`.
5. Run one real small-value purchase/refund test to verify live receipt URLs, webhook delivery, Resend billing email (`billing@stepfield.dev`), and plan upgrade/downgrade behavior.
