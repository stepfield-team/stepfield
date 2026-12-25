"use client";

import Link from "next/link";
import ArrowRight from "reicon-react/icons/ArrowRight";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";
import { BurnHeading } from "./burn-heading";
import { LightField } from "./light-field";
import { Reveal } from "./reveal";

export function ClosingCtaSection() {
  return (
    <section
      id="get-started"
      aria-labelledby="cta-title"
      className="scroll-mt-24 pt-8 pb-14 sm:pt-12 sm:pb-20"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <div className="relative isolate overflow-hidden rounded-[28px] sm:rounded-4xl">
          <LightField
            className="[--field-ceiling:220px] sm:[--field-ceiling:260px] lg:[--field-ceiling:310px]"
            reach={0.62}
            seed={2.4}
          />

          <div className="relative mx-auto flex max-w-190 flex-col items-center px-5 pt-20 pb-24 text-center sm:pt-24 sm:pb-32 lg:pt-28 lg:pb-40">
            <h2
              id="cta-title"
              className="text-[clamp(1.875rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance text-foreground"
            >
              <BurnHeading
                segments={[
                  { text: "See all of production.", breakAfter: "" },
                  { text: "Grant zero write access." },
                ]}
              />
            </h2>

            <Reveal delay={0.06}>
              <p className="mt-5 max-w-125 text-[17px] leading-relaxed text-pretty text-foreground/75 sm:text-xl/normal">
                Connect your existing providers read-only with zero migration. Map live
                infrastructure, unify analytics, and plug in your coding agents in minutes.
              </p>
            </Reveal>

            <Reveal delay={0.12}>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
                <a
                  href={CONSOLE_SIGN_UP_URL}
                  className="group inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#f7f3ec] px-3.5 text-[13px]/none font-medium whitespace-nowrap text-[#0a0a09] shadow-tile transition-[background-color,transform] duration-200 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
                >
                  <span className="sm:hidden">Connect stack</span>
                  <span className="hidden sm:inline">Connect your stack</span>
                  <ArrowRight
                    className="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5 sm:size-4"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </a>
                <Link
                  href="/pricing"
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 text-[13px]/none font-medium whitespace-nowrap text-foreground backdrop-blur-md transition-[background-color,border-color,transform] duration-200 hover:border-white/25 hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
                >
                  View pricing
                </Link>
              </div>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}
