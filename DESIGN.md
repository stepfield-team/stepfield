# Design System — Stepfield (`DESIGN.md`)

## Visual World & Palette (Dark-Only)

Dark-mode-only obsidian operating layer derived from Arclight's high-contrast `.dark` palette (`#0a0a09` ground, `#151514` muted surface, `#1d1d1b` elevated cards, `#272725` hairlines, `#f6f5f2` warm bone ink, `#a4a29c` muted ink, `#ff7d42` signal ember).

- **Global Tokens (`packages/ui/src/tokens.css`)**:
  - **Obsidian polarity**: `--background: #0a0a09`, `--foreground: #f6f5f2`, `--muted: #151514`, `--muted-foreground: #a4a29c`, `--card: #1d1d1b`, `--border: #272725`, `--surface: #1f1f1d`, `--nav: #232321`.
  - **Brand Signal & Rust**: `--accent: #ff7d42`, `--accent-hover: #ff9460`, `--accent-foreground: #111110`, `--accent-soft: #2a1a10`, `--accent-ink: #ffa273`, `--rust: #451c10`.
  - **Hero & Closing CTA Horizon (`LightField`)**: `--field-base: #121110`, `--field-warm: #451c10`, `--field-mid: #ad421a`, `--field-deep: #e37230`, `--field-spark: #b55d2d`, `--field-spark-lit: #f2ad78`, `--grid-line: #ffffff0b`.
  - **Pro Pricing Card Glow (`CardGlow`)**: `--glow-core: #fff2e3`, `--glow-warm: #ffb169`, `--glow-mid: #f1601f`, `--glow-deep: #96301a`.
  - **Lower Interactive Metallic Stages (`OrganicMist`)**: Brushed anodized alloy palettes (`titanium`, `cobalt-steel`, `steel-teal`, `champagne-bronze`, `pewter-sage`, `copper-alloy`, `obsidian`) rendered in WebGL2 with specular relief normals, diagonal sheen bands, halftone option, and film grain.

## Layout, Spacing & Typography Contract

- **Standard Container**: `mx-auto w-full max-w-[1200px] px-5 sm:px-8 lg:px-10` across all page sections (hero outer card uses `max-w-[1800px] px-2 sm:px-3`).
- **Vertical Rhythm**:
  - Opening thesis (`StatementSection`): `py-24 sm:py-32 lg:py-36`.
  - Standalone sections (`OperatingModelSection`, `PipelineSection`, `FaqSection`): `py-14 sm:py-20 lg:py-24`.
  - Coupled platform showcase (`PlatformHubSection` + `StackHubSection`): `pt-14 pb-5 sm:pt-20 sm:pb-6 lg:pt-24 lg:pb-8` followed immediately by `pt-0 pb-16 sm:pb-24 lg:pb-28`.
  - Closing CTA: `pt-8 pb-14 sm:pt-12 sm:pb-20`.
- **Typography (`Schibsted Grotesk` + `JetBrains Mono`)**:
  - Hero `<h1>`: `clamp(2.4rem, 5vw, 4rem)`, `leading-[1.04]`, `tracking-[-0.038em]`, `font-medium`.
  - Section `<h2>`: `clamp(1.75rem, 3.4vw, 2.75rem)`, `leading-[1.08]`, `tracking-[-0.03em]`, `font-medium`.
  - Lead body copy: `15px–17px`, `leading-[1.6]`, `text-muted-foreground`.
  - Minimum UI text size: `12px` (`text-xs`, `tabular-nums` for telemetry/counters).

## Signature Surfaces & Responsive Patterns

- **Scroll-Morphing Top-Docked Notch Navbar**: Floating pill over hero (`Platform`, `MCP`, `Pricing`, `FAQ`, split CTA); docks smoothly to `top: 0` with concave outer SVG corner fillets once `window.scrollY > 12`.
- **Bottom-Bleeding Parallax Hero Console**: Clipped flush to the rounded hero card bottom edge (`h-[320px] sm:h-[385px] lg:h-[430px]`) with `useScroll` + `useTransform([0, 1], [0, -110])` parallax over a `540px` console containing a `52px` collapsed left rail, dotted multi-cloud whole-stack topology (`Vercel Frontend ↔ Render API → Upstash Redis / Neon Postgres / Cloudflare DNS`), interactive `Deploy stack` trigger, and fixed-height Account Ownership & Env Wiring Inspector.
- **Console Operational Surfaces (`apps/app`)**:
  - **Main Dashboard (`/$orgSlug`) & Setup/Transition Skeleton**: All-Projects Combined Operational & Analytics Dashboard (`24h`/`7d`/`30d` selector, 5 KPI cards, 2-column Recharts deployment & connected signal charts, Projects Portfolio grid with `Board` & `Analytics` deep-links, Scoped Recent Deployments feed, built-in **AI Production Insights** panel, and Remote MCP card). Both `OverviewSkeleton` and `ConsoleBackdropSkeleton` (behind `/workspace-setup` and `WorkspaceTransitionLoader`) mirror this exact layout.
  - **Project Infra Board (`/$orgSlug/projects/$projectSlug`, default tab)**: Full-bleed dotted React Flow canvas with crisp service cards (provider mark, status dot, attached resource/branch/domain footer strip), dashed animated env-wiring connectors, top-right `Deploy stack` + `+ Add` cluster, bottom-left floating vertical zoom/grid/undo/redo/layers rail, and right-hand slide-over Service Inspector drawer (`Deploys`, `Variables`, `Logs`, `Settings`).
  - **Project-Wise Analytics (`/$orgSlug/projects/$projectSlug?tab=analytics`)**: Same chart language and AI Production Insights card as the All-Projects Overview, isolated strictly to the selected project's services and connected signals.
  - **Auth Split Showcase (`AuthShowcasePanel`)**: 3-stage machined metallic showcase covering `Deploy stack` (your own accounts), `AI insights` (analytics correlation across projects), and `MCP sign-off` (human-gated coding agent actions).
- **Fixed-Height Proportionally Scaled Interactive Stages**: `PlatformHubSection` locks stage height (`h-[430px] sm:h-[580px] lg:h-[690px]`) and scales its `448px × 516px` studio window via `ResizeObserver` so switching across all 6 distinct modals never shifts layout height. On `< lg`, capability copy renders bare (no card frame) above a 6-segment horizontal story progress bar.
- **Sleek 2-Row Opposite-Direction Logo Marquee**: Thin dark frosted monochrome logo tiles (`56×72px` / `62×82px`) with smooth edge masks and an Awwwards-style blur + centered frosted pill CTA (`View all integrations ↗`) revealed on hover.

## Centralized Console Component System (`@stepfield/ui`)

All `apps/app` dashboard, onboarding, and modal surfaces consume centralized primitives from **`@stepfield/ui`** built on **`radix-ui` (`1.9.1`)** + **`class-variance-authority` (`0.7.1`)** + `clsx`/`tailwind-merge` + `lucide-react`. Never use native HTML `<select>` or bespoke oversized form controls inside the console.

| Token / Primitive | Height / Width | Padding | Radius | Typography |
|---|---|---|---|---|
| **`Button` / `Input` / `Select` (`xs`)** | `28px` (`h-7`) | `px-2`–`px-2.5` | `6px` (`rounded-md`) | `12px` (`text-xs`), `font-medium` |
| **`Button` / `Input` / `Select` (`sm`)** | `32px` (`h-8`) | `px-2.5`–`px-3` | `8px` (`rounded-lg`) | `12px` (`text-xs`), `font-medium` |
| **`Button` / `Input` / `Select` (`md`, default)** | **`36px` (`h-9`)** | `px-3`–`px-3.5` | **`8px` (`rounded-lg`)** | **`13px` (`text-[13px]`)** |
| **`Button` / `Input` (`lg`)** | `40px` (`h-10`) | `px-3.5`–`px-4` | `8px` (`rounded-lg`) | `14px` (`text-sm`) |
| **`Label`** | auto | `mb-1.5` (`6px`) | — | `12px` (`text-xs/4`), `font-medium` |
| **`Badge` / Invite Chip** | `22px` (`sm`) / `24px` (`md`) | `px-2` / `px-2.5` | `rounded-full` | `12px` (`text-xs`), `font-medium` |
| **`Card` (`compact` / `default`)** | auto | `16px` (`p-4`) / **`20px` (`p-5`)** | `12px` (`rounded-xl`) | Title: `17px/6`, `tracking-[-0.02em]` |
| **`Card` (`modal`) / `DialogContent`** | `max-w-96` (`384px`) / `max-w-md` (`448px`) | **`20px` (`p-5`)** | `16px` (`rounded-2xl`) | Desc: `12px/relaxed`, `muted-foreground` |
| **Form vertical cadence** | — | `space-y-3.5` (`14px`) | — | Action gap: `mt-4` (`16px`), inline: `gap-2` |
