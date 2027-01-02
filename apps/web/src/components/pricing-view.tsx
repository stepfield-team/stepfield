"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import Minus from "reicon-react/icons/Minus";
import { BurnHeading } from "./burn-heading";
import { CardGlow } from "./card-glow";
import { ClosingCtaSection } from "./closing-cta-section";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";
import { captureMarketingEvent } from "@/lib/posthog";
import { Reveal } from "./reveal";

type BillingCycle = "monthly" | "yearly";
type TierId = "starter" | "pro" | "team";

interface PricingTier {
  id: TierId;
  name: string;
  featured?: boolean;
  badge?: string;
  description: string;
  price: Record<BillingCycle, string>;
  unit: Record<BillingCycle, [string, string]>;
  tablePrice: Record<BillingCycle, [string, string]>;
  cta: string;
  mobileCta?: string;
  tableCta: string;
  features: string[];
}

const TIERS: PricingTier[] = [
  {
    id: "starter",
    name: "Starter",
    description:
      "For solo developers and indie apps connecting their first production stack.",
    price: { monthly: "$0", yearly: "$0" },
    unit: {
      monthly: ["free forever,", "no card needed"],
      yearly: ["free forever,", "no card needed"],
    },
    tablePrice: {
      monthly: ["$0 / month", "Free forever"],
      yearly: ["$0 / month", "Free forever"],
    },
    cta: "Connect your stack",
    mobileCta: "Connect stack",
    tableCta: "Start free",
    features: [
      "1 workspace & live infra board",
      "Up to 5 read-only connected providers",
      "20 AI credits/month (7-day chat history)",
      "Up to 250K logs/month (7-day retention) & audit trail",
      "Read-only Remote MCP for Claude Code, Codex, Cursor",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    featured: true,
    badge: "Most popular",
    description:
      "For technical founders and teams unifying multi-cloud analytics, topology, and AI insights.",
    price: { monthly: "$19", yearly: "$15" },
    unit: {
      monthly: ["per workspace / mo,", "billed monthly"],
      yearly: ["per workspace / mo,", "billed yearly"],
    },
    tablePrice: {
      monthly: ["$19 / workspace / mo", "Billed monthly"],
      yearly: ["$15 / workspace / mo", "Billed yearly"],
    },
    cta: "Start 7-day free trial",
    tableCta: "Start 7-day trial",
    features: [
      "Unlimited mapped services on the Live Infra Board",
      "1,000 AI credits/month (90-day chat history)",
      "All 18 read-only hosting, DNS, data, job & analytics connectors",
      "Up to 5M logs/month (30-day retention) & AI production insights",
      "Root-cause release correlation across commits & providers",
      "Cloudflare DNS/TLS checks & 90-day append-only audit log",
    ],
  },
  {
    id: "team",
    name: "Team",
    description:
      "For multi-app agencies and engineering orgs that need strict workspace isolation.",
    price: { monthly: "$59", yearly: "$47" },
    unit: {
      monthly: ["per team / mo,", "billed monthly"],
      yearly: ["per team / mo,", "billed yearly"],
    },
    tablePrice: {
      monthly: ["$59 / team / mo", "Billed monthly"],
      yearly: ["$47 / team / mo", "Billed yearly"],
    },
    cta: "Start 7-day free trial",
    tableCta: "Start 7-day trial",
    features: [
      "Everything in Pro",
      "5,000 pooled AI credits/month (1-year chat history)",
      "Up to 25M logs/month (1-year retention) & burst protection",
      "Isolated client & environment workspaces",
      "Per-workspace OAuth 2.1 Remote MCP access controls",
      "1-year append-only audit log & custom webhooks",
    ],
  },
];

interface CompareGroup {
  title: string;
  rows: {
    label: string;
    values: Record<TierId, boolean | string>;
  }[];
}

const COMPARE_GROUPS: CompareGroup[] = [
  {
    title: "Plan limits",
    rows: [
      {
        label: "Base plan",
        values: {
          starter: "No card required",
          pro: "Starter +",
          team: "Pro +",
        },
      },
      {
        label: "Free trial",
        values: {
          starter: "—",
          pro: "7 days",
          team: "7 days",
        },
      },
      {
        label: "Workspaces",
        values: {
          starter: "1",
          pro: "3",
          team: "Unlimited isolated",
        },
      },
      {
        label: "Connected providers",
        values: {
          starter: "Up to 5",
          pro: "All 17 core",
          team: "All + custom",
        },
      },
      {
        label: "Services on Live Infra Board",
        values: {
          starter: "Up to 10",
          pro: "Unlimited",
          team: "Unlimited",
        },
      },
    ],
  },
  {
    title: "Live Infra Board & Analytics",
    rows: [
      {
        label: "Multi-provider live topology board",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Live redacted log streaming (SSE)",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Monthly AI credits",
        values: { starter: "20 / mo", pro: "1,000 / mo", team: "5,000 / mo" },
      },
      {
        label: "Monthly log ingestion cap",
        values: { starter: "250K / mo", pro: "5M / mo", team: "25M / mo" },
      },
      {
        label: "Analytics & log retention",
        values: { starter: "7 days", pro: "30 days", team: "1 year" },
      },
      {
        label: "Combined & per-project AI insights",
        values: { starter: false, pro: true, team: true },
      },
      {
        label: "Cross-provider spend & scaling forecasts",
        values: { starter: false, pro: true, team: true },
      },
    ],
  },
  {
    title: "Remote MCP & Read-Only Safety",
    rows: [
      {
        label: "Read-only Remote MCP (6 analytical tools)",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Root-cause release trace correlation",
        values: { starter: false, pro: true, team: true },
      },
      {
        label: "Cloudflare DNS-only record & TLS checks",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Zero env-var reads & zero write scopes",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Per-workspace OAuth 2.1 MCP policies",
        values: { starter: false, pro: false, team: true },
      },
    ],
  },
  {
    title: "Security & Support",
    rows: [
      {
        label: "Server-side encrypted OAuth & API tokens",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Multi-repo project scoping",
        values: { starter: true, pro: true, team: true },
      },
      {
        label: "Append-only human & agent audit log",
        values: { starter: "7 days", pro: "90 days", team: "1 year" },
      },
      {
        label: "Support channel",
        values: {
          starter: "Email & notes",
          pro: "Priority email",
          team: "Shared channel",
        },
      },
    ],
  },
];

const EVERY_PLAN_GUARANTEES = [
  "Zero hosting migration",
  "Strictly read-only scopes",
  "Zero env-var reads",
  "7-day refund policy",
] as const;

const SPRING = { type: "spring" as const, stiffness: 460, damping: 38 };

function CellValue({ value }: { value: boolean | string }) {
  if (typeof value === "string") return <span>{value}</span>;
  if (value) {
    return (
      <span className="inline-flex items-center justify-center">
        <Check className="size-4 text-accent" strokeWidth={1.85} aria-hidden="true" />
        <span className="sr-only">Included</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-center">
      <Minus className="size-4 text-foreground/25" strokeWidth={1.8} aria-hidden="true" />
      <span className="sr-only">Not included</span>
    </span>
  );
}

export function PricingView() {
  const reducedMotion = useReducedMotion();
  const cycleId = useId();
  const mobileTierId = useId();
  const [cycle, setCycle] = useState<BillingCycle>("yearly");
  const [mobileTier, setMobileTier] = useState<TierId>("pro");

  return (
    <div className="pt-32 sm:pt-40">
      <section aria-labelledby="pricing-title" className="pb-24 sm:pb-32">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="mx-auto flex max-w-180 flex-col items-center text-center">
            <h1
              id="pricing-title"
              className="text-[clamp(2.2rem,4.2vw,3.35rem)] leading-[1.06] font-medium tracking-[-0.035em] text-balance"
            >
              <BurnHeading
                trigger="load"
                delayMs={80}
                text="Pricing that scales with your stack"
              />
            </h1>
            <Reveal delay={0.06}>
              <p className="mt-5 max-w-140 text-[17px] leading-relaxed text-pretty text-muted-foreground sm:text-lg">
                Start free with zero hosting migration and strictly read-only scopes.
                Upgrade when your team needs unified multi-cloud analytics and AI
                production insights.
              </p>
            </Reveal>
          </div>

          {/* Billing cycle switcher */}
          <Reveal delay={0.08} className="mt-9 flex justify-center">
            <div
              role="group"
              aria-label="Billing period"
              className="inline-flex rounded-full border border-white/8 bg-muted p-1"
            >
              {(
                [
                  { id: "monthly" as const, label: "Monthly" },
                  { id: "yearly" as const, label: "Yearly", badge: "Save 20%" },
                ] as const
              ).map((opt) => {
                const active = cycle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setCycle(opt.id);
                      captureMarketingEvent("pricing_cycle_toggled", { cycle: opt.id });
                    }}
                    className="relative flex h-10 cursor-pointer items-center gap-2 rounded-full px-4 text-sm leading-none font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-pressed:text-foreground"
                  >
                    {active ? (
                      <motion.span
                        layoutId={cycleId}
                        transition={reducedMotion ? { duration: 0 } : SPRING}
                        className="absolute inset-0 rounded-full border border-white/8 bg-card"
                      />
                    ) : null}
                    <span className="relative">{opt.label}</span>
                    {"badge" in opt && opt.badge ? (
                      <span className="relative flex h-5.5 items-center rounded-full bg-accent-soft px-2 text-xs text-accent-ink">
                        {opt.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </Reveal>

          {/* 3-card grid with WebGL luminous ember glow on Pro */}
          <div className="mt-12 grid gap-5 lg:grid-cols-3">
            {TIERS.map((tier, idx) => {
              const isFeatured = Boolean(tier.featured);
              return (
                <Reveal key={tier.id} delay={idx * 0.05}>
                  <article
                    className={`relative grid h-full content-start gap-8 rounded-[28px] border p-7 sm:p-8 sm:max-lg:grid-cols-2 sm:max-lg:gap-10 ${
                      isFeatured
                        ? "border-accent/35 bg-surface pb-14 text-surface-foreground sm:pb-16"
                        : "border-white/8 bg-muted"
                    }`}
                  >
                    {isFeatured ? <CardGlow radius={28} /> : null}

                    <div className="relative">
                      <div className="flex h-7 items-center justify-between">
                        <h2 className="text-xl font-medium tracking-[-0.02em]">
                          {tier.name}
                        </h2>
                        {tier.badge ? (
                          <span className="flex h-7 items-center gap-2 rounded-full bg-white/10 px-3 text-xs leading-none font-medium">
                            <span className="size-1.5 rounded-full bg-accent" />
                            {tier.badge}
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-2.5 text-[15px] leading-relaxed text-muted-foreground lg:min-h-12">
                        {tier.description}
                      </p>

                      <p className="mt-8 flex items-end gap-3">
                        <span className="text-[3.15rem] leading-none font-medium tracking-[-0.04em] tabular-nums">
                          {tier.price[cycle]}
                        </span>
                        <span className="pb-1 text-muted-foreground text-sm/tight">
                          {tier.unit[cycle][0]}
                          <br />
                          {tier.unit[cycle][1]}
                        </span>
                      </p>

                      <a
                        href={CONSOLE_SIGN_UP_URL}
                        onClick={() =>
                          captureMarketingEvent("pricing_cta_clicked", {
                            tier: tier.id,
                            cycle,
                          })
                        }
                        className={`group mt-8 flex h-10.5 w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13px]/none font-medium whitespace-nowrap transition-[background-color,transform] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none ${
                          isFeatured
                            ? "bg-[#f7f3ec] text-[#0a0a09] hover:bg-white"
                            : "border border-white/12 bg-card text-foreground hover:border-white/25 hover:bg-white/8"
                        }`}
                      >
                        {tier.mobileCta ? (
                          <>
                            <span className="sm:hidden">{tier.mobileCta}</span>
                            <span className="hidden sm:inline">{tier.cta}</span>
                          </>
                        ) : (
                          tier.cta
                        )}
                        <ArrowRight
                          className="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5 sm:size-4"
                          strokeWidth={1.6}
                          aria-hidden="true"
                        />
                      </a>
                    </div>

                    <ul className="relative flex flex-col gap-3 text-[15px] leading-snug sm:max-lg:pt-1">
                      {tier.features.map((feat) => (
                        <li key={feat} className="flex gap-3">
                          <Check
                            className="mt-0.5 size-4 shrink-0 text-accent"
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                          {feat}
                        </li>
                      ))}
                    </ul>
                  </article>
                </Reveal>
              );
            })}
          </div>

          <Reveal delay={0.08}>
            <p className="mt-8 text-center text-sm text-muted-foreground">
              All prices in USD. Payments, global cards, UPI, and VAT/GST invoices are
              handled by Dodo Payments (our Merchant of Record). No card required for
              Starter; upgrade or change plans anytime. Billing questions? Write to{" "}
              <a
                href="mailto:billing@stepfield.dev"
                className="text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
              >
                billing@stepfield.dev
              </a>
              .
            </p>
          </Reveal>

          {/* Revolte-style semantic comparison table */}
          <div className="mt-20 sm:mt-24">
            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-foreground">
                  <BurnHeading text="Compare plans" />
                </h2>
                <p className="mt-3 max-w-140 text-[15px] leading-[1.6] text-muted-foreground sm:text-[17px]">
                  Every feature across Starter, Pro, and Team. Toggle Monthly or Yearly
                  above to update the column rates live.
                </p>
              </div>

              <div
                role="group"
                aria-label="Plan to inspect"
                className="inline-flex rounded-full border border-white/8 bg-muted p-1 sm:hidden"
              >
                {TIERS.map((item) => {
                  const active = mobileTier === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMobileTier(item.id)}
                      className="relative flex h-10 cursor-pointer items-center rounded-full px-4 text-sm leading-none font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-pressed:text-foreground"
                    >
                      {active ? (
                        <motion.span
                          layoutId={mobileTierId}
                          transition={reducedMotion ? { duration: 0 } : SPRING}
                          className="absolute inset-0 rounded-full border border-white/8 bg-card"
                        />
                      ) : null}
                      <span className="relative">{item.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <Reveal delay={0.06} className="mt-8 sm:mt-12">
              <div className="w-full overflow-x-auto">
                <table className="w-full border-separate border-spacing-0 text-left text-sm/snug sm:text-[15px]">
                  <caption className="sr-only">
                    Stepfield plan comparison across Starter, Pro, and Team
                  </caption>
                  <thead>
                    <tr>
                      <th
                        scope="col"
                        className="w-[54%] border-b border-white/12 px-2 pt-2 pb-6 align-bottom font-medium text-muted-foreground sm:w-[34%] sm:px-4"
                      >
                        <span className="text-xs font-medium text-muted-foreground">
                          Features
                        </span>
                      </th>
                      {TIERS.map((tier) => {
                        const isPro = Boolean(tier.featured);
                        return (
                          <th
                            key={tier.id}
                            scope="col"
                            className={`border-b px-3 pt-5 pb-6 text-center align-bottom font-normal sm:w-[22%] sm:px-5 ${
                              mobileTier === tier.id ? "" : "max-sm:hidden"
                            } ${
                              isPro
                                ? "rounded-t-2xl border-x border-t border-b-white/12 border-x-accent/25 border-t-accent/45 bg-accent/6"
                                : "border-white/12"
                            }`}
                          >
                            <span className="flex flex-col items-center">
                              <span className="inline-flex items-center gap-2 text-[16px] font-medium tracking-[-0.015em] text-foreground">
                                {tier.name}
                                {tier.badge ? (
                                  <span className="hidden rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent-ink lg:inline-flex">
                                    Popular
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-1.5 block text-muted-foreground tabular-nums text-xs/snug">
                                <span className="block">{tier.tablePrice[cycle][0]}</span>
                                <span className="block text-muted-foreground/80">
                                  {tier.tablePrice[cycle][1]}
                                </span>
                              </span>
                              <a
                                href={CONSOLE_SIGN_UP_URL}
                                className={`mt-4 inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-4 text-xs font-medium whitespace-nowrap transition-[background-color,border-color,transform] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.97] ${
                                  isPro
                                    ? "bg-[#f7f3ec] text-[#0a0a09] hover:bg-white"
                                    : "border border-white/14 bg-white/4 text-foreground hover:border-white/25 hover:bg-white/9"
                                }`}
                              >
                                {tier.tableCta}
                              </a>
                            </span>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>

                  {COMPARE_GROUPS.map((group, groupIdx) => {
                    const isLastGroup = groupIdx === COMPARE_GROUPS.length - 1;
                    return (
                      <tbody key={group.title}>
                        <tr>
                          <th
                            scope="colgroup"
                            className={`px-2 pb-3 text-left text-xs font-medium text-foreground/90 sm:px-4 ${
                              groupIdx === 0 ? "pt-7" : "pt-9"
                            }`}
                          >
                            {group.title}
                          </th>
                          {TIERS.map((tier) => (
                            <td
                              key={tier.id}
                              aria-hidden="true"
                              className={`${
                                mobileTier === tier.id ? "" : "max-sm:hidden"
                              } ${
                                tier.featured
                                  ? "border-x border-x-accent/25 bg-accent/6"
                                  : ""
                              }`}
                            />
                          ))}
                        </tr>
                        {group.rows.map((row, rowIdx) => {
                          const isVeryLastRow =
                            isLastGroup && rowIdx === group.rows.length - 1;
                          return (
                            <tr
                              key={row.label}
                              className="transition-colors hover:bg-white/2"
                            >
                              <th
                                scope="row"
                                className="border-b border-white/8 px-2 py-3.5 text-left font-normal text-foreground/85 sm:px-4"
                              >
                                {row.label}
                              </th>
                              {TIERS.map((tier) => {
                                const isPro = Boolean(tier.featured);
                                return (
                                  <td
                                    key={tier.id}
                                    className={`border-b px-3 py-3.5 text-center sm:px-5 ${
                                      mobileTier === tier.id ? "" : "max-sm:hidden"
                                    } ${
                                      isPro
                                        ? `border-x border-x-accent/25 bg-accent/6 font-medium text-foreground ${
                                            isVeryLastRow
                                              ? "rounded-b-2xl border-b-accent/30"
                                              : "border-b-white/8"
                                          }`
                                        : "border-white/8 text-muted-foreground"
                                    }`}
                                  >
                                    <CellValue value={row.values[tier.id]} />
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    );
                  })}
                </table>
              </div>

              {/* Honest guarantees strip — zero unverified certifications */}
              <div className="mt-10 flex flex-col gap-3 border-t border-white/9 pt-7 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm font-medium text-foreground">On every plan</p>
                <ul className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
                  {EVERY_PLAN_GUARANTEES.map((item) => (
                    <li key={item} className="inline-flex items-center gap-2">
                      <Check
                        className="size-3.5 shrink-0 text-accent"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      {item === "7-day refund policy" ? (
                        <Link
                          href="/refund"
                          className="underline decoration-foreground/30 underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
                        >
                          {item}
                        </Link>
                      ) : (
                        <span>{item}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <ClosingCtaSection />
    </div>
  );
}
