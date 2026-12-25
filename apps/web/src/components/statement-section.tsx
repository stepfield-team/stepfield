"use client";

import { useRef } from "react";
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
} from "motion/react";
import Bell from "reicon-react/icons/Bell";
import Grid from "reicon-react/icons/Grid";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { Reveal } from "./reveal";

const STATEMENT =
  "A strictly read-only analytical control plane for every service across your production stack. Map deployed infrastructure from your own accounts, unify deployments, logs, traffic, errors, and spend in one workspace, and feed safe context to your coding agents via Remote MCP.";

const WORDS = STATEMENT.split(" ");

const PILLARS = [
  {
    icon: Bell,
    title: "Unified production analytics",
    body: "Combine deployment velocity, PostHog and GA4 traffic, Sentry errors, uptime, email delivery, and cloud spend across all projects or one app.",
  },
  {
    icon: Grid,
    title: "One live infra board",
    body: "Map every Vercel, Render, Railway, or Fly.io service, Supabase or Neon database, Upstash cache, and Cloudflare DNS zone with zero migration.",
  },
  {
    icon: ShieldCheck,
    title: "Strictly read-only by design",
    body: "Zero write scopes, zero environment variable reads, and zero production blast radius—with every sync and MCP read recorded in audit.audit_events.",
  },
];

function ScrubWord({
  word,
  index,
  total,
  progress,
  reduced,
}: {
  word: string;
  index: number;
  total: number;
  progress: MotionValue<number>;
  reduced: boolean;
}) {
  // Smooth continuous reading-pass ramp matching the integrations statement scrub
  const start = (index / total) * 0.78;
  const end = Math.min(1, start + 0.14);
  const opacity = useTransform(progress, [start, end], [0.22, 1]);

  return (
    <motion.span
      style={reduced ? undefined : { opacity }}
      className={reduced ? "inline text-foreground" : "inline"}
    >
      {word}{" "}
    </motion.span>
  );
}

export function StatementSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const reduced = Boolean(useReducedMotion());
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start 86%", "end 62%"],
  });

  return (
    <section
      ref={sectionRef}
      aria-label="Stepfield product thesis"
      className="pt-28 pb-24 sm:pt-36 sm:pb-32 lg:pt-40 lg:pb-36"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <p className="max-w-230 text-[clamp(1.625rem,3vw,2.45rem)] leading-[1.24] font-medium tracking-[-0.03em] text-pretty text-foreground">
          {WORDS.map((word, idx) => (
            <ScrubWord
              key={`${word}-${idx}`}
              word={word}
              index={idx}
              total={WORDS.length}
              progress={scrollYProgress}
              reduced={reduced}
            />
          ))}
        </p>

        <div className="mt-20 grid gap-8 sm:mt-24 sm:grid-cols-3 sm:gap-10 lg:mt-28">
          {PILLARS.map((pillar, idx) => {
            const Icon = pillar.icon;
            return (
              <Reveal key={pillar.title} delay={idx * 0.05}>
                <h2 className="flex items-center gap-2.5 text-[17px] leading-snug font-medium tracking-[-0.015em] text-foreground">
                  <Icon
                    className="size-4.5 shrink-0 text-accent"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <span>{pillar.title}</span>
                </h2>
                <p className="mt-2.5 text-pretty text-muted-foreground text-sm/relaxed">
                  {pillar.body}
                </p>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
