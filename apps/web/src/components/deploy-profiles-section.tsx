"use client";

import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import Check from "reicon-react/icons/Check";
import Database from "reicon-react/icons/Database";
import Fingerprint from "reicon-react/icons/Fingerprint";
import Lock from "reicon-react/icons/Lock";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { BurnHeading } from "./burn-heading";
import { BrandMark } from "./provider-marks";
import { Reveal } from "./reveal";

type ProfileMode = "monitor" | "deploy";

interface CapabilityRow {
  label: string;
  monitor: { text: string; active: boolean };
  deploy: { text: string; active: boolean };
}

const CAPABILITY_ROWS: CapabilityRow[] = [
  {
    label: "Logs, deployments & release graph",
    monitor: { text: "Allowed", active: true },
    deploy: { text: "Allowed", active: true },
  },
  {
    label: "Env key parity & DNS/TLS checks",
    monitor: { text: "Allowed", active: true },
    deploy: { text: "Allowed", active: true },
  },
  {
    label: "Provision hosts & databases from GitHub",
    monitor: { text: "Disabled", active: false },
    deploy: { text: "Enabled", active: true },
  },
  {
    label: "Inject env vars & cross-service URLs",
    monitor: { text: "Disabled", active: false },
    deploy: { text: "Enabled", active: true },
  },
  {
    label: "Production rollbacks & DNS changes",
    monitor: { text: "Disabled", active: false },
    deploy: { text: "Approval-gated", active: true },
  },
];

const STACK_STEPS = [
  {
    step: "1",
    layer: "Database",
    detail: "Provisions Postgres or MongoDB and captures the connection string server-side.",
    marks: ["neon", "supabase"] as const,
    extra: "MongoDB Atlas",
  },
  {
    step: "2",
    layer: "Backend",
    detail: "Creates the API service from your GitHub repo with DATABASE_URL injected.",
    marks: ["render", "railway", "fly"] as const,
    extra: null,
  },
  {
    step: "3",
    layer: "Frontend",
    detail: "Builds the web app with the live backend endpoint wired into env config.",
    marks: ["vercel", "netlify"] as const,
    extra: null,
  },
  {
    step: "4",
    layer: "DNS & health",
    detail: "Optionally sets routing records and maps every service onto the live board.",
    marks: ["cloudflare", "github"] as const,
    extra: null,
  },
];

const AUDIT_GUARANTEES = [
  {
    title: "Trigger-guarded table",
    body: "UPDATE, DELETE, and TRUNCATE are rejected by PostgreSQL triggers on audit.audit_events.",
  },
  {
    title: "Actor-attributed",
    body: "Separates user, agent, api_key, and system entries with organization, action, and request ID.",
  },
  {
    title: "RBAC-scoped reads",
    body: "Accessible strictly to members with auditLog:read inside the owning organization.",
  },
];

export function DeployProfilesSection() {
  const reduced = Boolean(useReducedMotion());
  const tabId = useId();
  const [profile, setProfile] = useState<ProfileMode>("deploy");

  return (
    <section
      id="permissions"
      aria-labelledby="permissions-title"
      className="scroll-mt-24 py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <h2
            id="permissions-title"
            className="max-w-145 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
          >
            <BurnHeading text="Monitor safely, or deploy your whole stack in one click" />
          </h2>
          <Reveal delay={0.05}>
            <p className="max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
              Choose a Monitor profile for visibility, or opt into Deploy to provision
              frontends, APIs, and databases straight from GitHub—with every action on an
              immutable audit log.
            </p>
          </Reveal>
        </div>

        {/* Two-panel bento: Monitor vs Deploy profiles + One-click full-stack deploy order */}
        <div className="mt-10 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
          {/* Left panel: Interactive Monitor vs Deploy permission profiles */}
          <Reveal className="flex">
            <div className="flex w-full flex-col justify-between rounded-2xl border border-white/10 bg-[#131417] p-6 lg:p-7">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[15px] font-medium text-foreground">
                    <ShieldCheck
                      className="size-4.5 shrink-0 text-accent"
                      strokeWidth={1.65}
                      aria-hidden="true"
                    />
                    <h3>Permission profiles</h3>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Permission profile comparison"
                    className="inline-flex items-center rounded-full border border-white/10 bg-[#0b0c0e] p-0.5"
                  >
                    {(
                      [
                        { id: "monitor" as const, label: "Monitor" },
                        { id: "deploy" as const, label: "Deploy" },
                      ] as const
                    ).map((opt) => {
                      const active = profile === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setProfile(opt.id)}
                          className={`relative h-7.5 cursor-pointer rounded-full px-3.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                            active
                              ? "text-[#0a0a09]"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {active ? (
                            <motion.span
                              layoutId={tabId}
                              transition={
                                reduced
                                  ? { duration: 0 }
                                  : { type: "spring", stiffness: 440, damping: 34 }
                              }
                              className="absolute inset-0 rounded-full bg-foreground"
                            />
                          ) : null}
                          <span className="relative">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="mt-2.5 text-sm/relaxed text-muted-foreground">
                  {profile === "monitor"
                    ? "Connect scoped read tokens when you only want logs, topology, and release correlation."
                    : "Grant write scopes on the providers you choose so Stepfield can provision, wire env vars, and roll back."}
                </p>

                <dl className="mt-6 divide-y divide-white/7 border-t border-b border-white/7 text-sm">
                  {CAPABILITY_ROWS.map((row) => {
                    const state = row[profile];
                    return (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-3 py-3"
                      >
                        <dt className="min-w-0 text-foreground/90">{row.label}</dt>
                        <dd
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-xs font-medium ${
                            state.active
                              ? state.text === "Approval-gated"
                                ? "bg-accent-soft text-accent-ink"
                                : "bg-status-ok/12 text-status-ok"
                              : "bg-white/6 text-muted-foreground"
                          }`}
                        >
                          {state.active ? (
                            <Check className="size-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                          ) : (
                            <Lock className="size-3 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                          )}
                          <span>{state.text}</span>
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>

              <p className="mt-5 text-xs/relaxed text-muted-foreground">
                Set per provider connection. Upgrade from Monitor to Deploy only on the
                hosts and databases you want Stepfield to manage.
              </p>
            </div>
          </Reveal>

          {/* Right panel: One-click full-stack deploy sequence */}
          <Reveal delay={0.06} className="flex">
            <div className="flex w-full flex-col justify-between rounded-2xl border border-white/10 bg-[#131417] p-6 lg:p-7">
              <div>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[15px] font-medium text-foreground">
                    One-click full-stack deploy order
                  </h3>
                  <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-muted-foreground">
                    Planned
                  </span>
                </div>
                <p className="mt-2.5 text-sm/relaxed text-muted-foreground">
                  Connect GitHub, pick your target providers, and Stepfield provisions
                  services in dependency order—wiring real URLs and secrets server-side.
                </p>

                <ol className="mt-6 divide-y divide-white/7 border-t border-b border-white/7">
                  {STACK_STEPS.map((item) => (
                    <li
                      key={item.step}
                      className="flex flex-col gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#0b0c0e] font-mono text-xs tabular-nums text-foreground/85">
                          {item.step}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">
                            {item.layer}
                          </p>
                          <p className="mt-0.5 text-xs/relaxed text-muted-foreground">
                            {item.detail}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 pl-9 sm:pl-0">
                        {item.marks.map((id) => (
                          <span
                            key={id}
                            title={id}
                            className="flex size-7 items-center justify-center rounded-lg border border-white/10 bg-[#0b0c0e] text-foreground/85"
                          >
                            <BrandMark id={id} className="size-3.5" />
                          </span>
                        ))}
                        {item.extra ? (
                          <span
                            title={item.extra}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-[#0b0c0e] px-2 text-xs text-muted-foreground"
                          >
                            <Database className="size-3 shrink-0" aria-hidden="true" />
                            <span>Mongo</span>
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>

              <p className="mt-5 text-xs/relaxed text-muted-foreground">
                Secrets stay inside the AES-256-GCM vault and move straight between
                provider APIs—never returned to browsers or MCP clients.
              </p>
            </div>
          </Reveal>
        </div>

        {/* Append-only audit trail architectural guarantee bar */}
        <Reveal delay={0.1} className="mt-3">
          <div className="rounded-2xl border border-white/10 bg-[#131417] p-6 lg:p-7">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-2.5">
                <Fingerprint
                  className="size-4.5 shrink-0 text-accent"
                  strokeWidth={1.65}
                  aria-hidden="true"
                />
                <h3 className="text-[15px] font-medium text-foreground">
                  Append-only audit log for every action
                </h3>
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                audit.audit_events
              </span>
            </div>

            <div className="mt-5 grid gap-5 border-t border-white/7 pt-5 sm:grid-cols-3 sm:gap-8">
              {AUDIT_GUARANTEES.map((item) => (
                <div key={item.title}>
                  <p className="text-sm font-medium text-foreground">{item.title}</p>
                  <p className="mt-1.5 text-xs/relaxed text-muted-foreground">
                    {item.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
