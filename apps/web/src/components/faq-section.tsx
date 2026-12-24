"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import ArrowUpRight from "reicon-react/icons/ArrowUpRight";
import Plus from "reicon-react/icons/Plus";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";
import { BurnHeading } from "./burn-heading";
import { Reveal } from "./reveal";

const FAQS = [
  {
    q: "Do we have to migrate our hosting or databases to Stepfield?",
    a: "No. Stepfield connects above your existing accounts via OAuth, scoped API tokens, webhooks, and GitHub MCP tools. Your apps stay on Vercel, Render, Railway, Fly.io, Netlify, Supabase, or Neon—with Cloudflare scoped strictly to DNS management.",
  },
  {
    q: "What is the difference between Monitor and Deploy permission profiles?",
    a: "Monitor connects scoped read credentials so Stepfield watches logs, deployments, DNS/SSL drift, and spend without touching live services. Deploy unlocks write scopes per provider so Stepfield can provision backends, frontends, and databases from GitHub, inject env vars, and execute approval-gated rollbacks.",
  },
  {
    q: "Can Stepfield deploy a full stack across multiple providers in one click?",
    a: "Yes — that orchestration workflow is planned on top of the Deploy profile. Pick your GitHub repo and target stack (for example Neon or MongoDB Atlas for data, Render or Railway for your API, Vercel or Netlify for your frontend, and optional Cloudflare DNS). Stepfield creates resources in dependency order and injects connection URLs server-side without returning secrets to the browser.",
  },
  {
    q: "How is the audit log protected against tampering?",
    a: "Every recorded event lands in a dedicated PostgreSQL audit.audit_events table guarded by BEFORE UPDATE, DELETE, and TRUNCATE triggers at the database layer. Events track actor type (user, agent, api_key, system), action, resource, organization, and request ID, and can only be read by authorized org members.",
  },
  {
    q: "How is the Live Infra Board different from a single-cloud canvas?",
    a: "Unlike single-host canvases that only map services inside one PaaS, Stepfield renders your entire multi-provider stack—Vercel frontend, Railway API, Upstash Redis, Supabase Postgres, and Inngest workers—on one live topology board.",
  },
  {
    q: "How does Stepfield pricing work?",
    a: "Solo builders can start on the Free Starter tier, with transparent Pro and Team tiers for always-on root-cause diagnosis, human-gated MCP rollbacks, and multi-workspace isolation. See the Pricing page for full details.",
  },
];

export function FaqSection() {
  const reducedMotion = Boolean(useReducedMotion());
  const baseId = useId();
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="scroll-mt-24 py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto grid w-full max-w-300 gap-12 px-5 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:px-10">
        <div>
          <h2
            id="faq-title"
            className="text-[clamp(1.875rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
          >
            <BurnHeading text="Questions, answered" />
          </h2>
          <Reveal delay={0.05}>
            <p className="mt-4 max-w-110 text-[16px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
              Evaluating Stepfield for your production stack? Connect your providers and
              explore the control plane in minutes.
            </p>
          </Reveal>
          <Reveal delay={0.1}>
            <a
              href={CONSOLE_SIGN_UP_URL}
              className="group mt-7 inline-flex cursor-pointer items-center gap-1.5 rounded-full text-[15px] font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors duration-200 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              <span className="sm:hidden">Connect stack</span>
              <span className="hidden sm:inline">Connect your stack</span>
              <ArrowUpRight
                className="size-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </a>
          </Reveal>
        </div>

        {/* Original Arclight dark rounded accordion cards */}
        <ul className="flex flex-col gap-2">
          {FAQS.map((item, idx) => {
            const isOpen = openIdx === idx;
            const buttonId = `${baseId}-btn-${idx}`;
            const panelId = `${baseId}-panel-${idx}`;
            return (
              <Reveal key={item.q} delay={idx * 0.03}>
                <li className="rounded-3xl bg-muted">
                  <h3>
                    <button
                      id={buttonId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenIdx(isOpen ? null : idx)}
                      className="flex w-full cursor-pointer items-start justify-between gap-6 rounded-3xl py-4 pr-4 pl-6 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pl-7"
                    >
                      <span className="py-1.5 font-medium tracking-[-0.01em] text-foreground text-[17px]/6">
                        {item.q}
                      </span>
                      <span
                        className={`flex size-9 shrink-0 items-center justify-center rounded-full transition-[transform,background-color,color] duration-300 ${
                          isOpen
                            ? "rotate-45 bg-foreground text-background"
                            : "bg-card text-foreground"
                        }`}
                      >
                        <Plus className="size-4" strokeWidth={1.6} aria-hidden="true" />
                      </span>
                    </button>
                  </h3>

                  <AnimatePresence initial={false}>
                    {isOpen ? (
                      <motion.div
                        id={panelId}
                        role="region"
                        aria-labelledby={buttonId}
                        initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <p className="max-w-150 pr-16 pb-6 pl-6 text-[15px] leading-relaxed text-pretty text-muted-foreground sm:pb-7 sm:pl-7">
                          {item.a}
                        </p>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </li>
              </Reveal>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
