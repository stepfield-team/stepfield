"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import Envelope from "reicon-react/icons/Envelope";
import Lifebuoy from "reicon-react/icons/Lifebuoy";
import Plus from "reicon-react/icons/Plus";
import Users from "reicon-react/icons/Users";
import { BurnHeading } from "./burn-heading";
import { ClosingCtaSection } from "./closing-cta-section";
import { OrganicMist } from "./organic-mist";
import { Reveal } from "./reveal";
import { captureMarketingEvent } from "@/lib/posthog";

const CONTACT_FAQS = [
  {
    q: "How do I get started or request a walkthrough?",
    a: "Choose Stack setup & onboarding in the form above and share the providers you run today, or sign straight into the Stepfield console to connect your first workspace without migration.",
  },
  {
    q: "How quickly will Stepfield reply?",
    a: "We aim to reply to messages within 2 business days. For urgent questions, email hello@stepfield.dev directly with your stack summary.",
  },
  {
    q: "What should I include in my message?",
    a: "Share your main deployment hosts (Vercel, Render, Railway, Fly.io, or Netlify), databases, background job runners, and which AI coding agent (Claude Code, Codex, or Cursor) you want to connect over MCP.",
  },
  {
    q: "Where do I get product support, billing help, or report security issues?",
    a: "Email support@stepfield.dev for product support and connector questions, billing@stepfield.dev for invoices or plan changes, and security@stepfield.dev for vulnerability reports or data requests. Account emails come from auth@stepfield.dev and sentinel alerts from alerts@stepfield.dev.",
  },
];

export function ContactView() {
  const reducedMotion = Boolean(useReducedMotion());
  const faqBaseId = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [topic, setTopic] = useState("Stack setup & onboarding");
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid work email address.");
      return;
    }
    if (!company.trim()) {
      setError("Please enter your company or project name.");
      return;
    }
    if (!message.trim()) {
      setError("Please share a short note about what you need.");
      return;
    }
    setError("");
    setSent(true);
    captureMarketingEvent("contact_form_submitted", {
      topic,
      has_company: Boolean(company.trim()),
    });
  };

  return (
    <>
      {/* 1. Split Hero + Form over brushed metallic titanium surface */}
      <section aria-labelledby="contact-title" className="px-2 pt-2 sm:px-3 sm:pt-3">
        <div className="relative isolate mx-auto max-w-[1800px] overflow-hidden rounded-[28px] sm:rounded-[36px] lg:rounded-[40px]">
          <OrganicMist palette="titanium" metallic grain={0.07} seed={2.6} />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/55 via-black/45 to-[#0a0a09]/82"
          />

          <div className="relative mx-auto grid w-full max-w-300 gap-12 px-5 pt-32 pb-16 sm:px-8 sm:pt-40 sm:pb-24 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:px-10 lg:pb-28">
            <div>
              <h1
                id="contact-title"
                className="text-[clamp(2.2rem,4.4vw,3.5rem)] leading-[1.06] font-medium tracking-[-0.036em] text-balance text-foreground"
              >
                <BurnHeading
                  trigger="load"
                  delayMs={80}
                  text="Talk to the Stepfield team"
                />
              </h1>
              <p className="mt-5 max-w-110 text-[16px] leading-[1.6] text-pretty text-foreground/80 sm:text-[17px]">
                Ask about stack setup, provider integrations, Cloudflare DNS scoping, or
                Remote MCP policies.
              </p>

              {/* Support / Community / Direct email rows matching Revolte's left rail */}
              <ul className="mt-10 divide-y divide-white/14 border-y border-white/14 text-[15px]">
                <li className="flex items-start gap-3.5 py-6">
                  <Lifebuoy
                    className="mt-0.5 size-4.5 shrink-0 text-accent"
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="font-medium text-foreground">Get product support</h2>
                    <p className="mt-1.5 text-pretty text-foreground/72 text-sm/relaxed">
                      Email us at{" "}
                      <a
                        href="mailto:support@stepfield.dev"
                        className="text-foreground underline decoration-foreground/35 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        support@stepfield.dev
                      </a>{" "}
                      with a brief description of the issue (include your stack or project
                      name if available). For billing or security, reach{" "}
                      <a
                        href="mailto:billing@stepfield.dev"
                        className="text-foreground underline decoration-foreground/35 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        billing@stepfield.dev
                      </a>{" "}
                      or{" "}
                      <a
                        href="mailto:security@stepfield.dev"
                        className="text-foreground underline decoration-foreground/35 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        security@stepfield.dev
                      </a>
                      .
                    </p>
                  </div>
                </li>

                <li className="flex items-start gap-3.5 py-6">
                  <Users
                    className="mt-0.5 size-4.5 shrink-0 text-accent"
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="font-medium text-foreground">Follow release updates</h2>
                    <p className="mt-1.5 text-pretty text-foreground/72 text-sm/relaxed">
                      Track official releases starting at v1.0.0 and engineering notes on
                      multi-provider operations.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                      <Link
                        href="/changelog"
                        className="font-medium text-foreground underline decoration-foreground/35 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        Changelog
                      </Link>
                      <Link
                        href="/blog"
                        className="font-medium text-foreground underline decoration-foreground/35 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        Engineering blog
                      </Link>
                    </div>
                  </div>
                </li>

                <li className="flex items-start gap-3.5 py-6">
                  <Envelope
                    className="mt-0.5 size-4.5 shrink-0 text-accent"
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="font-medium text-foreground">Direct email</h2>
                    <p className="mt-1.5 text-sm">
                      <a
                        href="mailto:hello@stepfield.dev"
                        className="text-foreground underline decoration-foreground/35 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        hello@stepfield.dev
                      </a>
                    </p>
                  </div>
                </li>
              </ul>
            </div>

            <div
              id="contact-form"
              className="scroll-mt-28 rounded-3xl border border-white/14 bg-[#101114]/90 p-6 shadow-window backdrop-blur-xl sm:p-8 lg:p-9"
            >
            <div className="mb-6">
              <h2 className="text-[22px] leading-snug font-medium tracking-[-0.02em] text-foreground">
                Send us a message
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                All fields are required.
              </p>
            </div>

            {sent ? (
              <div className="py-10 text-center">
                <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-status-ok/15 text-status-ok">
                  <Check className="size-6" strokeWidth={2} aria-hidden="true" />
                </span>
                <h3 className="mt-5 text-[24px] font-medium tracking-tight text-foreground">
                  Message recorded
                </h3>
                <p className="mx-auto mt-2.5 max-w-100 text-[15px] leading-relaxed text-muted-foreground">
                  Thanks, {name.trim()}. For direct replies, write to{" "}
                  <a
                    href="mailto:hello@stepfield.dev"
                    className="text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                  >
                    hello@stepfield.dev
                  </a>
                  .
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSent(false);
                    setMessage("");
                  }}
                  className="mt-7 inline-flex h-11 cursor-pointer items-center justify-center rounded-full border border-white/15 px-5 text-sm font-medium text-foreground transition-colors hover:bg-white/6"
                >
                  Send another note
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="contact-name"
                      className="block text-sm font-medium text-foreground"
                    >
                      Name
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="mt-2 h-11 w-full rounded-xl border border-white/12 bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="contact-email"
                      className="block text-sm font-medium text-foreground"
                    >
                      Work email
                    </label>
                    <input
                      id="contact-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="alex@company.com"
                      className="mt-2 h-11 w-full rounded-xl border border-white/12 bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="contact-company"
                      className="block text-sm font-medium text-foreground"
                    >
                      Company or project
                    </label>
                    <input
                      id="contact-company"
                      type="text"
                      required
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Acme Prod"
                      className="mt-2 h-11 w-full rounded-xl border border-white/12 bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="contact-topic"
                      className="block text-sm font-medium text-foreground"
                    >
                      Topic
                    </label>
                    <select
                      id="contact-topic"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      className="mt-2 h-11 w-full rounded-xl border border-white/12 bg-background px-3.5 text-sm text-foreground focus:border-accent focus:outline-none"
                    >
                      <option>Stack setup &amp; onboarding</option>
                      <option>Connector request</option>
                      <option>MCP &amp; security questions</option>
                      <option>Team pricing &amp; partnerships</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="contact-message"
                    className="block text-sm font-medium text-foreground"
                  >
                    Message
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Share the deployment hosts, databases, or MCP workflow you want to connect..."
                    className="mt-2 w-full rounded-xl border border-white/12 bg-background px-3.5 py-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-accent focus:outline-none"
                  />
                </div>

                {error ? (
                  <p role="alert" className="text-sm text-accent-ink">
                    {error}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-muted-foreground">
                    Prefer email? Write to hello@stepfield.dev.
                  </p>
                  <button
                    type="submit"
                    className="group inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#f6f5f2] px-5 text-[13px]/none font-medium whitespace-nowrap text-[#0a0a09] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] sm:h-11 sm:gap-2 sm:px-6 sm:text-sm/none"
                  >
                    <span>Send message</span>
                    <ArrowRight
                      className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5 sm:size-4"
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
        </div>
      </section>

      {/* 2. Contact FAQ (modeled on revolte.ai/contact PageFaq using Stepfield accordions) */}
      <section
        aria-labelledby="contact-faq-title"
        className="py-14 sm:py-20 lg:py-24"
      >
        <div className="mx-auto grid w-full max-w-300 gap-12 px-5 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:px-10">
          <div>
            <h2
              id="contact-faq-title"
              className="text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="Questions about contacting Stepfield" />
            </h2>
            <Reveal delay={0.05}>
              <p className="mt-4 max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Still have questions? Our team can help you.
              </p>
            </Reveal>
            <Reveal delay={0.08}>
              <a
                href="#contact-form"
                className="group mt-7 inline-flex items-center gap-1.5 text-[15px] font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors duration-200 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
              >
                <span>Contact us</span>
                <ArrowRight
                  className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </a>
            </Reveal>
          </div>

          <ul className="flex flex-col gap-2">
            {CONTACT_FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              const buttonId = `${faqBaseId}-btn-${idx}`;
              const panelId = `${faqBaseId}-panel-${idx}`;
              return (
                <Reveal key={item.q} delay={idx * 0.03}>
                  <li className="rounded-3xl bg-muted">
                    <h3>
                      <button
                        id={buttonId}
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setOpenFaq(isOpen ? null : idx)}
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

      {/* 3. Closing CTA matching Revolte's CloseSection */}
      <ClosingCtaSection />
    </>
  );
}
