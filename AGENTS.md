# Stepfield Engineering Rules (`AGENTS.md`)

For product flows, package dependencies, and deployment, start with [the project context](docs/project-context.md). If present, `.codex/deployment.local.md` contains a dated, machine-local VM snapshot. Recheck live state before operational work.

## Package Manager & Runtime
- **Node.js**: 22+ required.
- **Package Manager**: `pnpm` strictly. Never use `npm` or `yarn` to install dependencies or manage lockfiles. (On Windows PowerShell 5.1, invoke `pnpm.cmd` for reliable output and exit codes.)
- **Monorepo**: Turborepo v2 (`turbo.json` using `tasks`: `build`, `dev`, `lint`, `typecheck`).
- **TypeScript**: Use the latest TypeScript release (`^7.1.2`) consistently across workspace packages (`.pnpmfile.cjs` provides TS 6 API strictly to `typescript-eslint` until upstream TS 7 support ships).

## Workspace Layout & Product Boundaries
- `apps/web` (`stepfield.dev`): Public multi-page marketing, product, integrations, MCP, pricing, and docs site only.
  - **Current built routes**: `/` (Landing), `/platform`, `/integrations`, `/mcp`, `/pricing`, `/blog`, `/changelog`, `/contact`, `/privacy`, `/terms`, plus `robots.ts`, `sitemap.ts`, `opengraph-image.tsx`, `not-found.tsx`, `error.tsx`. Future planned routes: `/docs`.
  - **Hard boundary**: Do **not** add authentication, databases, ORM clients, or backend API routes to `apps/web`.
  - All primary CTAs target `console.stepfield.dev`.
- `apps/app` (`console.stepfield.dev`): TanStack Start v1.0 (Vite 8 + Nitro Node server) strictly read-only product console consuming `@stepfield/ui`, `@stepfield/auth/client`, `@stepfield/contracts`, and `@stepfield/connectors`.
- `apps/api` (`api.stepfield.dev` + `auth.stepfield.dev` host alias): Hono v5 + `@stepfield/auth/server` + `@stepfield/crypto` + `@stepfield/connectors` + Inngest v4 + strictly read-only Remote MCP Streamable HTTP (`@modelcontextprotocol/server` v2 at `https://api.stepfield.dev/mcp`).
- `packages/ui` (`@stepfield/ui`): Internal JIT package powered by **`radix-ui` (`1.9.1`)** + **`class-variance-authority` (`0.7.1`)** + `clsx`/`tailwind-merge` exporting `./tokens.css`, `./cn`, `./logo`, `./button`, `./input`, `./label`, `./select`, `./badge`, `./card`, `./dialog`, and `./toast` (barrel `.`).
- `packages/db` (`@stepfield/db`): Internal JIT package providing Drizzle ORM (`pg`) client, `./operators` (single `drizzle-orm` identity across workspace), and schemas across `auth`, `public` (vault, governance, operations), and `audit` (append-only `audit_events`).
- `packages/auth` (`@stepfield/auth`): Internal JIT package wrapping **Better Auth (`1.7.31`)** with org-onboarding hooks, strictly read-only agent policies, RBAC, org-scoped API keys, passkeys, 2FA, platform admin, Read-Only Remote MCP OAuth 2.1 (`@better-auth/mcp` + `@better-auth/cimd` + `jwt` with `org_id` JWT claims), Redis `secondaryStorage`, and per-membership/org/user revocation epochs.
- `packages/crypto` (`@stepfield/crypto`): AES-256-GCM envelope encryption + KEK rotation ring + secret redaction.
- `packages/contracts` (`@stepfield/contracts`): Shared Zod v4 schemas across API, Console, and MCP (including `./board` for read-only Infra Board mapping).
- `packages/connectors` (`@stepfield/connectors`): 17-provider strictly read-only catalog (zero write/deploy/env-var-read calls) with live OAuth and token adapters across hosting, DNS, source metadata, databases, jobs, observability, analytics, and email.

## Brand, Layout Consistency & Frontend Standards
- Read `PRODUCT.md`, `DESIGN.md`, and `docs/mockups/` before modifying any UI.
- **Design skills**: Strictly `design-taste-frontend` and `impeccable`.
- **Palette, Themes & Materiality**:
  - Public landing site (`apps/web`) is strictly dark-only (`color-scheme: dark`, no light/dark theme toggle). Product console (`apps/app`) supports **Dark / Light / System** themes persisted in `localStorage` via semantic `--sf-*` tokens (`apps/app/src/styles.css`).
  - Global chrome, hero `LightField`, and closing CTA strictly use Arclight's dark tokens in `packages/ui/src/tokens.css` (`#0a0a09` obsidian ground, `#151514` muted, `#1d1d1b` card, `#272725` border, `#f6f5f2` ink, `#a4a29c` muted ink, `#ff7d42` signal ember).
  - Lower interactive stages (`OperatingModelSection`, `PlatformHubSection`, `StackHubSection`) use brushed metallic alloy WebGL palettes (`titanium`, `cobalt-steel`, `steel-teal`, `champagne-bronze`, `pewter-sage`, `copper-alloy`, `obsidian`) with film grain and specular rim highlights—do not default every lower modal to monochrome orange.
- **Strict Spacing & Container Consistency (apply automatically across all pages & sections)**:
  - **Container**: Every content section uses `mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10` (only the hero outer frame uses `max-w-[1800px] px-2 sm:px-3`).
  - **Vertical Rhythm**:
    - Opening thesis statement section: `py-24 sm:py-32 lg:py-36`.
    - Standard standalone sections: `py-14 sm:py-20 lg:py-24`.
    - Paired companion sections (e.g., `StackHubSection` directly beneath `PlatformHubSection`): upper section uses `pb-5 sm:pb-6 lg:pb-8` and companion block uses `pt-0` so coupled blocks stay visually unified.
    - Closing CTA section: `pt-8 pb-14 sm:pt-12 sm:pb-20`.
  - **Internal Card & Bento Spacing**: Keep grid gaps tight and consistent (`gap-3` for bento clusters, `p-6 sm:p-9 lg:p-11` for full-width feature panels, `p-6 lg:p-7` for capability cards).
- **Strict Typography Consistency**:
  - Hero `<h1>`: `text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-medium tracking-[-0.038em]`.
  - All Section `<h2>`: `text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em]`.
  - Section lead paragraphs: `text-[15px] sm:text-[17px] leading-[1.6] text-muted-foreground`.
  - Minimum UI text size: `12px` (`text-xs`)—never ship sub-`12px` text.
- **Fixed-Height Interactive Stages & Mobile Responsiveness**:
  - Interactive tabbed/selectable stages (`HeroSection` board, `OperatingModelSection`, `PlatformHubSection`) must lock their container height and scale fixed-aspect inner studio frames proportionally on mobile (`ResizeObserver` + `scale`) so switching tabs causes **0px layout shift**.
  - On mobile/tablet (`< lg`), never stack 6+ tall desktop selector cards above or below a stage; use compact single-row segmented controls or bare editorial copy with a segmented story progress bar (no card wrapper).
  - Never conditionally omit or swap DOM element types on initial render based on `useReducedMotion()` (causes React hydration mismatches under `prefers-reduced-motion: reduce`); keep identical markup and disable animation props instead.
- **Tailwind CSS v4 Canonical Classes (always write the latest v4 syntax)**:
  - Use canonical scale & shorthand utilities rather than arbitrary legacy forms: `max-w-300` (not `max-w-[1200px]`), `h-dvh` (not `h-[100dvh]`), `h-px` / `w-px`, `rounded-xl`/`2xl`/`3xl`/`4xl`, `size-*`, `z-100`, `p-*`/`px-*`/`py-*`, `inset-y-*`, `-translate-1/2`, `text-*/leading-*` (e.g., `text-xs/4`, `text-[17px]/6`, `sm:text-xl/normal`), and `truncate` without redundant `whitespace-nowrap`.
  - Use modern v4 utility names & opacity syntax: `bg-linear-to-*` (not `bg-gradient-to-*`), `bg-size-[...]` (not `bg-[length:...]`), `mask-[...]` (not `[mask-image:...]`), `transform-fill` (not `[transform-box:fill-box]`), `h-(--var)` (not `h-[var(--var)]`), `ease-sf` (not `ease-[cubic-bezier(0.22,1,0.36,1)]`), bare opacity steps (`bg-white/7`, `bg-white/12`, `bg-white/14` — never `white/[0.12]`), and negative arbitrary values inside brackets (`translate-y-[-2.5px]`).
  - Use `sr-only focus:not-sr-only` for skip links (never `-left-[9999px]`).
  - Keep `@custom-variant hover (&:hover);` in `apps/web/src/app/globals.css` (do **not** wrap in `@media (hover: hover)` or `@media (any-hover: hover)`, which breaks dropdown hover on this setup). **Never** delete working `base` + `hover:` class pairs (such as `decoration-foreground/30 hover:decoration-foreground`) to silence false-positive `tailwindcss(cssConflict)` editor diagnostics.
- **Hard bans**: Zero purple-to-blue gradients, zero AI sparkles, zero stock photos of people, zero nested decorative cards, zero eyebrows/kickers above headings, zero uppercase tracked mono labels, zero invented testimonials/metrics.
- **React & Next.js**: Server Components by default; isolate `"use client"` strictly to interactive islands; zero async waterfalls; minimal client JS.
- **Strict Dashboard & Console Component Rules (`apps/app` — mandatory)**:
  - **Always** import shared controls from `@stepfield/ui` (`Button`, `Input`, `InputGroup`, `Label`, `Select` / `SelectTrigger` / `SelectContent` / `SelectItem`, `Badge`, `Card`, `Dialog`).
  - **Never** use native HTML `<select>` elements or hand-roll bespoke oversized form controls/modals in dashboard views.
  - **Compact Density & Exact Padding Scale** (defined in `packages/ui/src/tokens.css` and `DESIGN.md`):
    - Control heights: `xs` = `28px` (`h-7`, compact inline role selects), `sm` = `32px` (`h-8`, toolbar/secondary), `md` = **`36px` (`h-9`, default inputs, selects, buttons)**, `lg` = `40px` (`h-10`, standalone auth only).
    - Control radii: `rounded-md` (`6px`, `xs`), `rounded-lg` (`8px`, `sm`/`md`/`lg` default), `pill` (`rounded-full`) strictly for chips/badges or standalone auth CTAs.
    - Control typography: `12px` (`text-xs`) for `xs`/`sm` & labels/badges; **`13px` (`text-[13px]`)** for default `md` inputs, selects, and buttons; never sub-`12px`.
    - Container padding: `Card` default = **`p-5` (`20px`)** (`rounded-xl`), `Card` compact = **`p-4` (`16px`)**, modal/dialog shell = **`p-5` (`20px`)** (`rounded-2xl`, `max-w-96`–`max-w-md`), form field stack = `space-y-3.5` (`14px`), label-to-input = `mb-1.5` (`6px`).
  - Keep `@source "../../../packages/ui/src";` in `apps/app/src/styles.css` so Tailwind v4 scans JIT primitives.
- **Verification**: Always run `pnpm typecheck`, `pnpm lint`, `pnpm build`, `design-taste-frontend` headless browser checks across desktop and mobile viewports (`1440`, `1024`, `768`, `390`, `320`), and `impeccable detect` / `impeccable shot` before considering UI changes complete.
