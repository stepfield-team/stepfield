"use client";

import Link from "next/link";
import ArrowUpRight from "reicon-react/icons/ArrowUpRight";
import { PROVIDERS } from "@/lib/stack";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { BurnHeading } from "./burn-heading";
import { OrganicMist } from "./organic-mist";
import { Reveal } from "./reveal";

interface MarqueeItem {
  id: BrandMarkId;
  name: string;
}

const ROW_ONE: MarqueeItem[] = [
  ...PROVIDERS.slice(0, 9).map((p) => ({ id: p.id, name: p.name })),
  { id: "claude", name: "Claude Code" },
];

const ROW_TWO: MarqueeItem[] = [
  ...PROVIDERS.slice(9).map((p) => ({ id: p.id, name: p.name })),
  { id: "codex", name: "OpenAI Codex" },
  { id: "cursor", name: "Cursor" },
];

export function StackHubSection() {
  const renderRow = (items: MarqueeItem[], direction: "left" | "right") => {
    const doubled = [...items, ...items];
    return (
      <div className="sf-marquee-mask relative w-full overflow-hidden py-0.5">
        <div
          className={`flex w-max gap-2.5 sm:gap-3 ${
            direction === "left" ? "animate-marquee-left" : "animate-marquee-right"
          } group-hover/marquee:[animation-play-state:paused]`}
        >
          {doubled.map((item, idx) => (
            <div
              key={`${item.id}-${idx}`}
              aria-hidden="true"
              title={item.name}
              className="flex h-14 w-18 shrink-0 items-center justify-center rounded-xl border border-white/8 bg-[#111216]/88 text-foreground/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] sm:h-15.5 sm:w-20.5"
            >
              <BrandMark id={item.id} className="size-5.5 sm:size-6" />
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <section
      id="integrations"
      aria-labelledby="stack-hub-title"
      className="scroll-mt-24 pt-0 pb-16 sm:pb-24 lg:pb-28"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <Reveal>
          <div className="relative isolate overflow-hidden rounded-[26px] border border-white/12 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_20px_50px_-24px_rgba(0,0,0,0.7)] sm:p-9 lg:p-11">
            <OrganicMist palette="obsidian" metallic grain={0.04} seed={4.1} />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/35 to-transparent"
            />

            <div className="relative z-10 grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-12">
              <div>
                <h2
                  id="stack-hub-title"
                  className="text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
                >
                  <BurnHeading
                    delayMs={100}
                    text="Works with the stack you already run"
                  />
                </h2>
                <p className="mt-4 max-w-110 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[16px]">
                  Connect Vercel, Render, Railway, Fly.io, Netlify, Cloudflare DNS,
                  GitHub, databases, and background jobs with minimal read-only scopes—while
                  Claude Code, Codex, and Cursor query live context over Remote MCP.
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
                  <Link
                    href="/integrations"
                    className="group inline-flex items-center gap-1.5 text-sm font-medium text-foreground underline decoration-white/30 underline-offset-4 transition-colors hover:decoration-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                  >
                    <span>Explore all integrations</span>
                    <ArrowUpRight
                      className="size-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  </Link>
                  <span className="rounded-full bg-black/50 px-2.5 py-0.5 font-mono text-xs text-foreground/90 backdrop-blur-sm">
                    17 integrations · Remote MCP
                  </span>
                </div>
              </div>

              {/* Right sleek 2-row brand marquee with Awwwards-style hover overlay CTA */}
              <div className="min-w-0">
                <div className="group/marquee relative flex flex-col justify-center py-2">
                  <div className="flex flex-col gap-2.5 transition-[filter,opacity,transform] duration-350 ease-sf group-focus-within/marquee:scale-[0.985] group-focus-within/marquee:opacity-40 group-focus-within/marquee:blur-[3px] group-hover/marquee:scale-[0.985] group-hover/marquee:opacity-40 group-hover/marquee:blur-[3px] sm:gap-3">
                    {renderRow(ROW_ONE, "left")}
                    {renderRow(ROW_TWO, "right")}
                  </div>

                  {/* Awwwards-style frosted pill overlay revealed on hover / keyboard focus */}
                  <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    <Link
                      href="/integrations"
                      className="group/cta pointer-events-auto inline-flex h-11 translate-y-1.5 scale-95 items-center gap-2 rounded-full border border-white/25 bg-[#f6f5f2] px-5 text-sm font-medium text-[#0a0a09] opacity-0 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.9)] transition-[opacity,transform,background-color] duration-300 ease-sf group-focus-within/marquee:translate-y-0 group-focus-within/marquee:scale-100 group-focus-within/marquee:opacity-100 group-hover/marquee:translate-y-0 group-hover/marquee:scale-100 group-hover/marquee:opacity-100 hover:bg-white focus-visible:translate-y-0 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98]"
                    >
                      <span>View all integrations</span>
                      <ArrowUpRight
                        className="size-4 transition-transform duration-300 group-hover/cta:translate-x-0.5 group-hover/cta:-translate-y-0.5"
                        strokeWidth={1.7}
                        aria-hidden="true"
                      />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
