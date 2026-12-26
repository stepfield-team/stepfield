"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ChevronDown from "reicon-react/icons/ChevronDown";
import { StepfieldMark } from "@stepfield/ui/logo";
import { BurnHeading } from "./burn-heading";
import { OrganicMist, type MistPalette } from "./organic-mist";

export interface LegalTable {
  headers: readonly string[];
  rows: ReadonlyArray<readonly string[]>;
}

export interface LegalSection {
  id: string;
  tocLabel: string;
  title: string;
  paragraphs: readonly string[];
  bullets?: readonly { label?: string; text: string }[];
  table?: LegalTable;
  note?: string;
}

export interface LegalDocumentProps {
  breadcrumbLabel: string;
  title: string;
  coverTitle: string;
  lastUpdated: string;
  scopeLabel: string;
  palette: MistPalette;
  seed: number;
  intro: string;
  sections: readonly LegalSection[];
  companionHref: string;
  companionLabel: string;
  companionDescription: string;
}

const RULER_TICKS = Array.from({ length: 48 }, (_, i) => i);

/** Crisp architectural topology schematic echoing Stepfield's Infra Board. */
function LegalSchematicOverlay() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 720 300"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      className="pointer-events-none absolute inset-0 size-full text-white/16"
    >
      {/* Orthogonal bus lines */}
      <g stroke="currentColor" strokeWidth="1" strokeLinecap="round">
        <path d="M96 58 H164 V118 H228" />
        <path d="M292 58 H360 V118 H424" />
        <path d="M488 58 H556 V118 H620" />
        <path d="M96 118 H164 V182 H228" />
        <path d="M292 118 H360 V182 H424" />
        <path d="M488 118 H556 V182 H620" />
        <path d="M96 182 H164 V242 H228" />
        <path d="M292 182 H360 V242 H424" />
        <path d="M488 182 H556 V242 H620" />
        <path d="M164 58 V242" strokeOpacity="0.45" />
        <path d="M360 58 V242" strokeOpacity="0.45" />
        <path d="M556 58 V242" strokeOpacity="0.45" />
      </g>

      {/* Subtle architectural node frames */}
      <g stroke="currentColor" strokeWidth="1" fill="rgba(255,255,255,0.03)">
        <rect x="32" y="42" width="64" height="32" rx="7" />
        <rect x="228" y="42" width="64" height="32" rx="7" />
        <rect x="424" y="42" width="64" height="32" rx="7" />
        <rect x="620" y="42" width="64" height="32" rx="7" />

        <rect x="32" y="102" width="64" height="32" rx="7" />
        <rect x="228" y="102" width="64" height="32" rx="7" />
        <rect x="424" y="102" width="64" height="32" rx="7" />
        <rect x="620" y="102" width="64" height="32" rx="7" />

        <rect x="32" y="166" width="64" height="32" rx="7" />
        <rect x="228" y="166" width="64" height="32" rx="7" />
        <rect x="424" y="166" width="64" height="32" rx="7" />
        <rect x="620" y="166" width="64" height="32" rx="7" />

        <rect x="32" y="226" width="64" height="32" rx="7" />
        <rect x="228" y="226" width="64" height="32" rx="7" />
        <rect x="424" y="226" width="64" height="32" rx="7" />
        <rect x="620" y="226" width="64" height="32" rx="7" />
      </g>
    </svg>
  );
}

export function LegalDocumentView({
  breadcrumbLabel,
  title,
  coverTitle,
  lastUpdated,
  scopeLabel,
  palette,
  seed,
  intro,
  sections,
  companionHref,
  companionLabel,
  companionDescription,
}: LegalDocumentProps) {
  const [activeId, setActiveId] = useState<string>(sections[0]?.id ?? "");
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [markerY, setMarkerY] = useState<number>(10);
  const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

  // Scrollspy tracking the section currently in reading focus
  useEffect(() => {
    const elements = sections
      .map((s) => document.getElementById(s.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (elements.length === 0) return;

    const updateFromScroll = () => {
      const scrollY = window.scrollY;
      const docHeight = document.documentElement.scrollHeight;
      const winHeight = window.innerHeight;

      if (scrollY + winHeight >= docHeight - 48) {
        setActiveId(elements[elements.length - 1]!.id);
        return;
      }

      const threshold = 152;
      let current = elements[0]!.id;
      for (const el of elements) {
        if (el.getBoundingClientRect().top <= threshold) {
          current = el.id;
        } else {
          break;
        }
      }
      setActiveId(current);
    };

    updateFromScroll();
    window.addEventListener("scroll", updateFromScroll, { passive: true });
    window.addEventListener("resize", updateFromScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateFromScroll);
      window.removeEventListener("resize", updateFromScroll);
    };
  }, [sections]);

  // Keep the desktop ruler indicator aligned with the active TOC item
  useEffect(() => {
    const linkEl = linkRefs.current[activeId];
    if (!linkEl) return;
    setMarkerY(linkEl.offsetTop + Math.round(linkEl.offsetHeight / 2));
  }, [activeId]);

  const activeSection = sections.find((s) => s.id === activeId) ?? sections[0];

  const handleJump = (id: string) => {
    setActiveId(id);
    setMobileTocOpen(false);
  };

  return (
    <article
      aria-labelledby="legal-page-title"
      className="pt-28 pb-20 sm:pt-36 sm:pb-24 lg:pt-40 lg:pb-28"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        {/* Editorial Header */}
        <header>
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 text-xs text-muted-foreground"
          >
            <span>Legal</span>
            <span aria-hidden="true" className="text-white/25">
              /
            </span>
            <span className="text-foreground/85">{breadcrumbLabel}</span>
          </nav>

          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:gap-12">
            <div>
              <h1
                id="legal-page-title"
                className="text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-medium tracking-[-0.038em] text-balance text-foreground"
              >
                <BurnHeading trigger="load" delayMs={60} text={title} />
              </h1>
              <p className="mt-3.5 text-sm text-muted-foreground sm:text-[15px]">
                Last updated: {lastUpdated}
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-6 border-t border-white/10 pt-5 sm:gap-10 lg:border-t-0 lg:pt-0">
              <div>
                <dt className="text-xs text-muted-foreground">Category</dt>
                <dd className="mt-1.5">
                  <span className="inline-flex items-center rounded-full border border-white/12 bg-white/5 px-3 py-0.5 text-xs font-medium text-foreground">
                    Legal
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Applies to</dt>
                <dd className="mt-1.5 text-[13px] font-medium text-foreground">
                  {scopeLabel}
                </dd>
              </div>
            </dl>
          </div>

          {/* Full-width Architectural Shader Cover Banner */}
          <div className="relative isolate mt-9 aspect-[16/10] w-full overflow-hidden rounded-[22px] border border-white/12 sm:mt-11 sm:aspect-[21/9] sm:rounded-[28px]">
            <OrganicMist palette={palette} metallic grain={0.075} seed={seed} />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/25 via-black/35 to-black/50"
            />
            <LegalSchematicOverlay />

            <div className="relative z-10 flex size-full flex-col items-center justify-center px-6 text-center">
              <div className="inline-flex items-center gap-2.5 text-white/95">
                <StepfieldMark size={22} className="shrink-0" />
                <span className="text-[16px] font-semibold tracking-[-0.02em] sm:text-[18px]">
                  Stepfield
                </span>
              </div>
              <p className="mt-2.5 text-[clamp(1.6rem,3.6vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.032em] text-balance text-white">
                {coverTitle}
              </p>
            </div>
          </div>
        </header>

        {/* Two-column editorial reading area with sticky ruler TOC */}
        <div className="mt-12 grid items-start gap-10 sm:mt-16 lg:mt-20 lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-16 xl:gap-20">
          {/* Mobile collapsible TOC */}
          <div className="lg:hidden">
            <button
              type="button"
              aria-expanded={mobileTocOpen}
              aria-controls="legal-mobile-toc"
              onClick={() => setMobileTocOpen((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-white/10 bg-muted px-4 py-3 text-left transition-colors hover:border-white/18 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="min-w-0">
                <span className="block text-xs text-muted-foreground">
                  On this page ({sections.length} sections)
                </span>
                <span className="mt-0.5 block truncate text-[13px] font-medium text-foreground">
                  {activeSection?.tocLabel}
                </span>
              </span>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className={`shrink-0 text-muted-foreground transition-transform duration-200 ease-sf ${
                  mobileTocOpen ? "rotate-180" : "rotate-0"
                }`}
              />
            </button>

            <div
              id="legal-mobile-toc"
              className={`grid transition-[grid-template-rows,opacity] duration-250 ease-sf motion-reduce:transition-none ${
                mobileTocOpen ? "mt-2 grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
              }`}
            >
              <div className="overflow-hidden">
                <nav
                  aria-label="On this page"
                  className="relative rounded-2xl border border-white/10 bg-muted/85 py-3 pr-4 pl-7"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-3 bottom-3 left-3 flex flex-col justify-between overflow-hidden"
                  >
                    {RULER_TICKS.slice(0, 26).map((t) => (
                      <span
                        key={t}
                        className={`block h-px ${t % 4 === 0 ? "w-2.5 bg-white/22" : "w-1.5 bg-white/10"}`}
                      />
                    ))}
                  </span>
                  <ul className="space-y-1">
                    {sections.map((sec) => {
                      const active = sec.id === activeId;
                      return (
                        <li key={sec.id}>
                          <a
                            href={`#${sec.id}`}
                            aria-current={active ? "location" : undefined}
                            onClick={() => handleJump(sec.id)}
                            className={`block rounded-lg px-2 py-1.5 text-[13px]/snug transition-colors ${
                              active
                                ? "font-medium text-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {sec.tocLabel}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
              </div>
            </div>
          </div>

          {/* Desktop sticky precision ruler TOC */}
          <aside className="hidden lg:sticky lg:top-24 lg:block">
            <nav aria-label="On this page" className="relative pl-6">
              {/* Precision vertical ruler ticks */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-1 left-0 flex flex-col justify-between overflow-hidden"
              >
                {RULER_TICKS.map((t) => (
                  <span
                    key={t}
                    className={`block h-px ${
                      t % 5 === 0 ? "w-2.5 bg-white/22" : "w-1.5 bg-white/10"
                    }`}
                  />
                ))}
              </span>

              {/* Active ember indicator tick aligned with current section */}
              <span
                aria-hidden="true"
                style={{ transform: `translateY(${markerY}px)` }}
                className="pointer-events-none absolute top-0 left-0 h-0.5 w-4 -translate-y-1/2 rounded-full bg-accent transition-transform duration-200 ease-sf motion-reduce:transition-none"
              />

              <ul className="space-y-2">
                {sections.map((sec) => {
                  const active = sec.id === activeId;
                  return (
                    <li key={sec.id}>
                      <a
                        ref={(el) => {
                          linkRefs.current[sec.id] = el;
                        }}
                        href={`#${sec.id}`}
                        aria-current={active ? "location" : undefined}
                        onClick={() => handleJump(sec.id)}
                        className={`block text-[13px]/snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                          active
                            ? "font-medium text-foreground"
                            : "text-muted-foreground/80 hover:text-foreground"
                        }`}
                      >
                        {sec.tocLabel}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </aside>

          {/* Main editorial reading body */}
          <div className="min-w-0 max-w-165">
            <p className="max-w-135 border-b border-white/10 pb-8 text-[16px] leading-[1.68] text-pretty text-foreground/90 sm:text-[17px]">
              {intro}
            </p>

            <div className="divide-y divide-white/8">
              {sections.map((sec) => (
                <section
                  key={sec.id}
                  id={sec.id}
                  aria-labelledby={`${sec.id}-heading`}
                  className="scroll-mt-28 py-9 sm:py-10"
                >
                  <h2
                    id={`${sec.id}-heading`}
                    className="max-w-135 text-[20px] leading-[1.2] font-medium tracking-[-0.025em] text-foreground sm:text-[24px]"
                  >
                    {sec.title}
                  </h2>

                  <div className="mt-4 max-w-135 space-y-4">
                    {sec.paragraphs.map((para, idx) => (
                      <p
                        key={idx}
                        className="text-[15px] leading-[1.72] text-pretty text-muted-foreground"
                      >
                        {para}
                      </p>
                    ))}
                  </div>

                  {sec.bullets && sec.bullets.length > 0 ? (
                    <ul className="mt-5 max-w-135 space-y-2.5">
                      {sec.bullets.map((item, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-3 text-[15px] leading-[1.68] text-muted-foreground"
                        >
                          <span
                            aria-hidden="true"
                            className="mt-2.5 size-1.5 shrink-0 rounded-full bg-accent/80"
                          />
                          <span>
                            {item.label ? (
                              <strong className="font-medium text-foreground">
                                {item.label}:{" "}
                              </strong>
                            ) : null}
                            {item.text}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {sec.table ? (
                    <div className="mt-6 overflow-x-auto rounded-2xl border border-white/10 bg-muted/60">
                      <table className="w-full min-w-120 border-collapse text-left text-[13px]">
                        <thead>
                          <tr className="border-b border-white/10 bg-white/3">
                            {sec.table.headers.map((header) => (
                              <th
                                key={header}
                                scope="col"
                                className="px-4 py-3 font-medium text-foreground"
                              >
                                {header}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/8">
                          {sec.table.rows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`px-4 py-3 align-top leading-relaxed ${
                                    cIdx === 0
                                      ? "font-medium text-foreground"
                                      : "text-muted-foreground"
                                  }`}
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {sec.note ? (
                    <div className="mt-5 max-w-135 rounded-xl border border-white/10 bg-muted/75 px-4 py-3.5 text-sm/relaxed text-foreground/85">
                      {sec.note}
                    </div>
                  ) : null}
                </section>
              ))}
            </div>

            {/* Companion legal link card */}
            <div className="mt-10 flex flex-col gap-4 rounded-2xl border border-white/10 bg-muted p-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[15px] font-medium text-foreground">
                  {companionLabel}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {companionDescription}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                <Link
                  href={companionHref}
                  className="group inline-flex h-10 items-center gap-1.5 rounded-full bg-[#f6f5f2] px-4 text-[13px]/none font-medium text-[#0a0a09] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span>Read {companionLabel}</span>
                  <ArrowRight
                    className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </Link>
                <Link
                  href="/contact"
                  className="inline-flex h-10 items-center rounded-full border border-white/14 bg-white/4 px-4 text-[13px]/none font-medium text-foreground transition-colors hover:border-white/25 hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Contact us
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
