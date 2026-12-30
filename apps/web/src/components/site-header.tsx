"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { McpAgent } from "@stepfield/icons/McpAgent";
import { Newspaper } from "@stepfield/icons/Newspaper";
import { Workflow } from "@stepfield/icons/Workflow";
import ArrowDownRight from "reicon-react/icons/ArrowDownRight";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ChevronDown from "reicon-react/icons/ChevronDown";
import CreditCard from "reicon-react/icons/CreditCard";
import Envelope from "reicon-react/icons/Envelope";
import FileText from "reicon-react/icons/FileText";
import Grid from "reicon-react/icons/Grid";
import History from "reicon-react/icons/History";
import Radio from "reicon-react/icons/Radio";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { StepfieldMark } from "@stepfield/ui/logo";
import { PlatformNavCard } from "./platform-nav-card";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";

const PLATFORM_MENU_ITEMS = [
  {
    href: "/platform",
    label: "Platform overview",
    desc: "Live infra board, analytics, and audit.",
    icon: Grid,
  },
  {
    href: "/#rollout",
    label: "Read-only setup",
    desc: "Minimal scopes, zero write blast radius.",
    icon: Radio,
  },
  {
    href: "/#how-it-works",
    label: "Analytical pipeline",
    desc: "Sync, map, correlate, and inspect.",
    icon: Workflow,
  },
  {
    href: "/mcp",
    label: "Remote MCP",
    desc: "Read-only tools for Claude, Codex & Cursor.",
    icon: McpAgent,
  },
] as const;

const FEATURED_INTEGRATIONS: {
  id: BrandMarkId;
  name: string;
  tint: string;
}[] = [
  { id: "github", name: "GitHub", tint: "#f6f5f2" },
  { id: "vercel", name: "Vercel", tint: "#f6f5f2" },
  { id: "render", name: "Render", tint: "#e5e7eb" },
  { id: "railway", name: "Railway", tint: "#d8dce3" },
  { id: "supabase", name: "Supabase", tint: "#3ecf8e" },
  { id: "inngest", name: "Inngest", tint: "#f6f5f2" },
];

const RESOURCES_GROUPS = [
  {
    title: "Legal",
    items: [
      {
        href: "/privacy",
        label: "Privacy Policy",
        desc: "Data handling & DNS scope.",
        icon: ShieldCheck,
      },
      {
        href: "/terms",
        label: "Terms of Service",
        desc: "Usage terms for Stepfield.",
        icon: FileText,
      },
      {
        href: "/refund",
        label: "Refund Policy",
        desc: "7-day trial & refund process.",
        icon: CreditCard,
      },
    ],
  },
  {
    title: "Company",
    items: [
      {
        href: "/blog",
        label: "Blog",
        desc: "Architecture & MCP notes.",
        icon: Newspaper,
      },
      {
        href: "/changelog",
        label: "Changelog",
        desc: "Releases starting at v1.0.0.",
        icon: History,
      },
    ],
  },
  {
    title: "Get in touch",
    items: [
      {
        href: "/contact",
        label: "Contact",
        desc: "Support & stack questions.",
        icon: Envelope,
      },
    ],
  },
] as const;

const RESOURCES_MENU_ITEMS = [
  {
    href: "/blog",
    label: "Blog",
    desc: "Architecture & MCP notes.",
    icon: Newspaper,
  },
  {
    href: "/changelog",
    label: "Changelog",
    desc: "Releases starting at v1.0.0.",
    icon: History,
  },
  {
    href: "/contact",
    label: "Contact",
    desc: "Support & stack questions.",
    icon: Envelope,
  },
  {
    href: "/privacy",
    label: "Privacy Policy",
    desc: "Data handling & DNS scope.",
    icon: ShieldCheck,
  },
  {
    href: "/terms",
    label: "Terms of Service",
    desc: "Usage terms for Stepfield.",
    icon: FileText,
  },
  {
    href: "/refund",
    label: "Refund Policy",
    desc: "7-day trial & refund process.",
    icon: CreditCard,
  },
] as const;

const DIRECT_LINKS = [
  { href: "/pricing", label: "Pricing" },
  { href: "/#faq", label: "FAQ" },
] as const;

type OpenMenu = "platform" | "resources" | null;

export function SiteHeader() {
  const pathname = usePathname();
  const reducedMotion = Boolean(useReducedMotion());
  const [docked, setDocked] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobilePlatformOpen, setMobilePlatformOpen] = useState(false);
  const [mobileResourcesOpen, setMobileResourcesOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const closeTimerRef = useRef<number | null>(null);
  const navRootRef = useRef<HTMLDivElement>(null);
  const menuOpenRef = useRef(false);
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const checkScroll = () => {
      if (menuOpenRef.current) return;
      setDocked(window.scrollY > 12);
      if (pathname === "/") {
        const hero = document.getElementById("hero-section");
        if (hero) {
          setPastHero(hero.getBoundingClientRect().bottom <= 80);
        } else {
          setPastHero(window.scrollY > 560);
        }
      } else {
        setPastHero(true);
      }
    };

    checkScroll();
    window.addEventListener("scroll", checkScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", checkScroll);
    };
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setOpenMenu(null);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        navRootRef.current &&
        !navRootRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const onResize = () => {
      if (window.innerWidth >= 768) {
        setMenuOpen(false);
      } else {
        setOpenMenu(null);
      }
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const html = document.documentElement;
    const body = document.body;
    const lockedScrollY = window.scrollY;
    const openPathname = pathnameRef.current;

    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevHtmlScrollBehavior = html.style.scrollBehavior;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;
    const prevBodyOverscroll = body.style.overscrollBehavior;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `-${lockedScrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overscrollBehavior = "none";

    return () => {
      html.style.scrollBehavior = "auto";
      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.overflow = prevBodyOverflow;
      body.style.position = prevBodyPosition;
      body.style.top = prevBodyTop;
      body.style.left = prevBodyLeft;
      body.style.right = prevBodyRight;
      body.style.width = prevBodyWidth;
      body.style.overscrollBehavior = prevBodyOverscroll;
      if (pathnameRef.current === openPathname) {
        window.scrollTo(0, lockedScrollY);
      }
      html.style.scrollBehavior = prevHtmlScrollBehavior;
    };
  }, [menuOpen]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const openDesktopMenu = (menu: Exclude<OpenMenu, null>) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setOpenMenu(menu);
  };

  const scheduleCloseMenu = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setOpenMenu(null);
    }, 160);
  };

  const closeAll = () => {
    setOpenMenu(null);
    setMenuOpen(false);
  };

  const toggleMobileMenu = () => {
    setMenuOpen((prev) => {
      if (!prev) {
        setMobilePlatformOpen(false);
        setMobileResourcesOpen(false);
      }
      return !prev;
    });
  };

  const isPlatformRoute =
    pathname === "/platform" ||
    pathname === "/mcp" ||
    pathname === "/integrations";

  const isResourcesRoute =
    pathname === "/blog" ||
    pathname === "/changelog" ||
    pathname === "/contact" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/refund";

  const hideMobileTopCta = pathname === "/" && !pastHero;

  return (
    <header
      className={`pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center transition-[padding] ease-sf ${
        menuOpen
          ? "bottom-0 px-0 pt-0 duration-280 md:bottom-auto md:px-3 md:pt-4 lg:pt-6"
          : docked
            ? "px-0 pt-0 duration-220"
            : "px-3 pt-4 duration-220 sm:pt-5 lg:pt-6"
      } ${
        menuOpen && docked ? "md:px-0 md:pt-0" : ""
      }`}
    >
      {/* Top-edge hairline strip when docked so concave fillets merge seamlessly */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-0 h-px bg-nav transition-opacity duration-300 ${
          docked && !menuOpen ? "opacity-100" : "opacity-0"
        }`}
      />

      <div
        ref={navRootRef}
        className={`pointer-events-auto relative flex w-full justify-center transition-[max-width] ease-sf md:w-auto md:max-w-none ${
          menuOpen ? "max-w-none duration-280" : "max-w-110 duration-200"
        }`}
      >
        {/* Left inverted concave corner fillet (visible when docked on md+) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 22 22"
          className={`pointer-events-none absolute top-0 -left-5.25 hidden size-5.5 text-nav transition-opacity duration-300 md:block ${
            docked ? "opacity-100" : "opacity-0"
          }`}
        >
          <path d="M0 0H22V22C22 9.85 12.15 0 0 0Z" fill="currentColor" />
        </svg>

        {/* Right inverted concave corner fillet (visible when docked on md+) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 22 22"
          className={`pointer-events-none absolute top-0 -right-5.25 hidden size-5.5 text-nav transition-opacity duration-300 md:block ${
            docked ? "opacity-100" : "opacity-0"
          }`}
        >
          <path d="M22 0H0V22C0 9.85 9.85 0 22 0Z" fill="currentColor" />
        </svg>

        {/* Single persistent pill shell that expands smoothly to fullscreen on mobile */}
        <div
          data-docked={docked}
          data-mobile-open={menuOpen}
          className={`relative flex w-full flex-col overflow-hidden text-white transition-[height,border-radius,background-color,box-shadow] ease-sf after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-white/9 after:transition-opacity md:w-auto md:overflow-visible md:after:hidden ${
            menuOpen
              ? "h-dvh rounded-none bg-[#121213] shadow-none duration-280 after:opacity-0 after:duration-75 md:h-auto md:bg-nav"
              : docked
                ? "h-14.5 rounded-t-none rounded-b-3xl bg-nav shadow-[0_20px_50px_-14px_rgb(0_0_0/0.85)] duration-200 after:opacity-100 after:delay-160 after:duration-150"
                : "h-13 rounded-[26px] bg-nav shadow-[0_12px_34px_-12px_rgb(0_0_0/0.7)] duration-200 after:opacity-100 after:delay-160 after:duration-150"
          } ${
            docked
              ? "md:rounded-t-none md:rounded-b-3xl md:border-x md:border-b md:border-white/8 md:shadow-[0_20px_50px_-14px_rgb(0_0_0/0.85)]"
              : "md:rounded-[26px] md:border md:border-white/9 md:shadow-[0_12px_34px_-12px_rgb(0_0_0/0.7)]"
          }`}
        >
          {/* Persistent top bar row — exact same pill header stays on top while pill expands */}
          <nav
            aria-label="Primary"
            className={`flex shrink-0 items-center pr-1.5 pl-4 transition-[height] ease-sf sm:pl-5 ${
              menuOpen
                ? "h-15 touch-none pr-3 pl-5 duration-260"
                : docked
                  ? "h-14.5 duration-200"
                  : "h-13 duration-200"
            }`}
          >
            <Link
              href="/"
              onClick={closeAll}
              aria-label="Stepfield home"
              className="inline-flex shrink-0 items-center gap-2.5 rounded-full text-[16px] leading-none font-semibold tracking-tight text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent sm:text-[17px]"
            >
              <StepfieldMark size={20} className="text-white" />
              Stepfield
            </Link>

            <ul className="ml-5 hidden h-9 items-center gap-0.5 md:flex lg:ml-9 lg:gap-1">
              <li
                onMouseEnter={() => openDesktopMenu("platform")}
                onMouseLeave={scheduleCloseMenu}
              >
                <button
                  type="button"
                  aria-expanded={openMenu === "platform"}
                  aria-controls="stepfield-platform-menu"
                  onClick={() =>
                    setOpenMenu((cur) =>
                      cur === "platform" ? null : "platform"
                    )
                  }
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-sm leading-none font-medium whitespace-nowrap transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:px-4 ${
                    openMenu === "platform" || isPlatformRoute
                      ? "bg-white/14 text-white"
                      : "text-white/75 hover:bg-white/12 hover:text-white"
                  }`}
                >
                  <span>Platform</span>
                  <ChevronDown
                    className={`size-3.5 transition-transform duration-200 ${
                      openMenu === "platform" ? "rotate-180" : ""
                    }`}
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                </button>
              </li>

              <li
                onMouseEnter={() => openDesktopMenu("resources")}
                onMouseLeave={scheduleCloseMenu}
              >
                <button
                  type="button"
                  aria-expanded={openMenu === "resources"}
                  aria-controls="stepfield-resources-menu"
                  onClick={() =>
                    setOpenMenu((cur) =>
                      cur === "resources" ? null : "resources"
                    )
                  }
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-sm leading-none font-medium whitespace-nowrap transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:px-4 ${
                    openMenu === "resources" || isResourcesRoute
                      ? "bg-white/14 text-white"
                      : "text-white/75 hover:bg-white/12 hover:text-white"
                  }`}
                >
                  <span>Resources</span>
                  <ChevronDown
                    className={`size-3.5 transition-transform duration-200 ${
                      openMenu === "resources" ? "rotate-180" : ""
                    }`}
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                </button>
              </li>

              {DIRECT_LINKS.map((item) => {
                const isActive =
                  item.href === "/pricing" && pathname === "/pricing";
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={closeAll}
                      aria-current={isActive ? "page" : undefined}
                      className={`flex h-9 items-center rounded-full px-3.5 text-sm leading-none font-medium whitespace-nowrap transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:px-4 ${
                        isActive
                          ? "bg-white/14 text-white"
                          : "text-white/75 hover:bg-white/12 hover:text-white"
                      }`}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>

            <div
              className={`ml-auto flex shrink-0 items-center transition-[gap] duration-250 md:ml-5 md:gap-1.5 lg:ml-9 ${
                hideMobileTopCta || menuOpen ? "gap-0" : "gap-1.5"
              }`}
            >
              {/* Split pill CTA — hidden on mobile home until hero scrolls away, and moves to bottom when drawer is open */}
              <a
                href={CONSOLE_SIGN_UP_URL}
                onClick={closeAll}
                className={`group h-9.5 shrink-0 cursor-pointer items-stretch overflow-hidden rounded-full bg-accent text-[13px]/none font-medium whitespace-nowrap transition-[opacity,transform,max-width] duration-250 ease-sf focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.97] md:h-10 md:text-sm/none ${
                  menuOpen
                    ? "hidden md:inline-flex md:visible md:pointer-events-auto md:max-w-none md:scale-100 md:opacity-100"
                    : hideMobileTopCta
                      ? "invisible pointer-events-none inline-flex max-w-0 scale-95 opacity-0 md:visible md:pointer-events-auto md:max-w-none md:scale-100 md:opacity-100"
                      : "visible pointer-events-auto inline-flex max-w-50 scale-100 opacity-100"
                }`}
              >
                <span className="flex items-center rounded-r-full bg-[#f7f3ec] px-3.5 text-[#0a0a09] transition-colors duration-200 group-hover:bg-white md:px-4">
                  <span className="hidden min-[380px]:inline">Connect stack</span>
                  <span className="min-[380px]:hidden">Start</span>
                </span>
                <span className="flex items-center justify-center pr-2.5 pl-1.5 text-[#0a0a09] md:pr-3 md:pl-2">
                  <ArrowDownRight
                    className="size-3.5 transition-transform duration-300 ease-sf group-hover:-rotate-45 md:size-4"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </span>
              </a>

              {/* Same button morphs smoothly from hamburger ≡ to close × as pill expands */}
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-controls="mobile-nav-drawer"
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                onClick={toggleMobileMenu}
                className="flex size-9.5 cursor-pointer items-center justify-center rounded-full bg-white/8 text-white transition-colors duration-200 hover:bg-white/16 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:hidden md:size-10"
              >
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                  className="size-5"
                >
                  <path
                    d="M4 7.5h12"
                    className={`origin-center transition-transform duration-300 transform-fill ${
                      menuOpen ? "translate-y-[2.5px] rotate-45" : ""
                    }`}
                  />
                  <path
                    d="M4 12.5h12"
                    className={`origin-center transition-transform duration-300 transform-fill ${
                      menuOpen ? "translate-y-[-2.5px] -rotate-45" : ""
                    }`}
                  />
                </svg>
              </button>
            </div>
          </nav>

          {/* Expanded Mobile Nav Body (inside the same morphing pill) */}
          <AnimatePresence initial={false}>
            {menuOpen ? (
              <motion.div
                id="mobile-nav-drawer"
                initial={reducedMotion ? false : { opacity: 0, y: -6 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
                }}
                exit={{ opacity: 0, transition: { duration: 0.08 } }}
                className="flex min-h-0 flex-1 touch-pan-y flex-col overflow-y-auto overscroll-contain border-t border-white/8 px-5 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:hidden"
              >
                <ul className="flex flex-col">
                  <li className="border-b border-white/9">
                    <button
                      type="button"
                      aria-expanded={mobilePlatformOpen}
                      onClick={() => setMobilePlatformOpen((v) => !v)}
                      className="flex min-h-15 w-full cursor-pointer items-center justify-between py-4 text-left text-[20px] font-medium tracking-[-0.02em] text-white transition-colors hover:text-white/90"
                    >
                      <span>Platform</span>
                      <ChevronDown
                        className={`size-5 text-white/60 transition-transform duration-200 ${
                          mobilePlatformOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {mobilePlatformOpen ? (
                        <motion.ul
                          initial={
                            reducedMotion ? false : { height: 0, opacity: 0 }
                          }
                          animate={{ height: "auto", opacity: 1 }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          transition={{
                            duration: 0.22,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="overflow-hidden pb-3"
                        >
                          {PLATFORM_MENU_ITEMS.map((item) => {
                            const Icon = item.icon;
                            return (
                              <li key={item.href}>
                                <Link
                                  href={item.href}
                                  onClick={closeAll}
                                  className="flex items-center gap-3.5 rounded-xl px-2 py-3 text-left transition-colors hover:bg-[#24262d] active:bg-[#2a2d35]"
                                >
                                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/90">
                                    <Icon
                                      className="size-4.5"
                                      strokeWidth={1.65}
                                      aria-hidden="true"
                                    />
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block font-medium text-white text-base/snug">
                                      {item.label}
                                    </span>
                                    <span className="mt-0.5 block text-[13px] leading-snug text-white/60">
                                      {item.desc}
                                    </span>
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </motion.ul>
                      ) : null}
                    </AnimatePresence>
                  </li>

                  <li className="border-b border-white/9">
                    <Link
                      href="/integrations"
                      onClick={closeAll}
                      className="flex min-h-15 items-center justify-between py-4 text-[20px] font-medium tracking-[-0.02em] text-white/90 transition-colors hover:text-white active:text-white"
                    >
                      <span>Integrations</span>
                      <span className="flex items-center gap-2.5">
                        <span className="flex items-center -space-x-1.5">
                          {FEATURED_INTEGRATIONS.slice(0, 3).map((item) => (
                            <span
                              key={item.id}
                              style={{ color: item.tint }}
                              className="flex size-7 items-center justify-center rounded-full border border-white/14 bg-[#1a1b1f]"
                            >
                              <BrandMark id={item.id} className="size-3.5" />
                            </span>
                          ))}
                        </span>
                        <ArrowRight
                          className="size-4.5 text-white/45"
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                      </span>
                    </Link>
                  </li>

                  <li className="border-b border-white/9">
                    <button
                      type="button"
                      aria-expanded={mobileResourcesOpen}
                      onClick={() => setMobileResourcesOpen((v) => !v)}
                      className="flex min-h-15 w-full cursor-pointer items-center justify-between py-4 text-left text-[20px] font-medium tracking-[-0.02em] text-white/90 transition-colors hover:text-white"
                    >
                      <span>Resources</span>
                      <ChevronDown
                        className={`size-5 text-white/60 transition-transform duration-200 ${
                          mobileResourcesOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {mobileResourcesOpen ? (
                        <motion.ul
                          initial={
                            reducedMotion ? false : { height: 0, opacity: 0 }
                          }
                          animate={{ height: "auto", opacity: 1 }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          transition={{
                            duration: 0.22,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="overflow-hidden pb-3"
                        >
                          {RESOURCES_MENU_ITEMS.map((item) => {
                            const Icon = item.icon;
                            return (
                              <li key={item.href}>
                                <Link
                                  href={item.href}
                                  onClick={closeAll}
                                  className="flex items-center gap-3.5 rounded-xl px-2 py-3 text-left transition-colors hover:bg-[#24262d] active:bg-[#2a2d35]"
                                >
                                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/90">
                                    <Icon
                                      className="size-4.5"
                                      strokeWidth={1.65}
                                      aria-hidden="true"
                                    />
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block font-medium text-white text-base/snug">
                                      {item.label}
                                    </span>
                                    <span className="mt-0.5 block text-[13px] leading-snug text-white/60">
                                      {item.desc}
                                    </span>
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </motion.ul>
                      ) : null}
                    </AnimatePresence>
                  </li>

                  {DIRECT_LINKS.map((item) => (
                    <li
                      key={item.href}
                      className="border-b border-white/9"
                    >
                      <Link
                        href={item.href}
                        onClick={closeAll}
                        className="flex min-h-15 items-center justify-between py-4 text-[20px] font-medium tracking-[-0.02em] text-white/90 transition-colors hover:text-white active:text-white"
                      >
                        <span>{item.label}</span>
                        <ArrowRight
                          className="size-4.5 text-white/45"
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>

                {/* Pinned bottom Platform Overview card + Connect stack CTA at the very bottom */}
                <div className="mt-auto flex flex-col gap-3 pt-5">
                  <PlatformNavCard compact onNavigate={closeAll} />

                  <a
                    href={CONSOLE_SIGN_UP_URL}
                    onClick={closeAll}
                    className="group inline-flex h-12 w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#f6f5f2] text-[15px] font-medium text-[#0a0a09] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98]"
                  >
                    <span>Connect stack</span>
                    <ArrowRight
                      className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                  </a>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        {/* Desktop Mega Menus — absolutely anchored so pill & fillets never shift */}
        <AnimatePresence>
          {openMenu === "platform" ? (
            <motion.div
              key="platform-menu"
              id="stepfield-platform-menu"
              onMouseEnter={() => openDesktopMenu("platform")}
              onMouseLeave={scheduleCloseMenu}
              initial={
                reducedMotion ? false : { opacity: 0, y: -8, scale: 0.985 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -6, scale: 0.985 }
              }
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="absolute top-full left-1/2 hidden w-[min(776px,calc(100vw-32px))] -translate-x-1/2 pt-2.5 md:block lg:w-[min(1020px,calc(100vw-32px))]"
            >
              <div className="rounded-[22px] border border-white/12 bg-[#111214] p-4 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_32px_84px_-18px_rgba(0,0,0,0.94)] lg:p-4.5">
                <div className="grid gap-4 md:grid-cols-[minmax(0,1.02fr)_1px_minmax(0,1.08fr)] lg:grid-cols-[minmax(0,0.98fr)_1px_minmax(0,1.05fr)_360px] lg:gap-5">
                  {/* Column 1: Tighter Platform surfaces */}
                  <div className="flex flex-col">
                    <p className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">
                      Platform
                    </p>
                    <ul className="flex flex-col gap-0.5">
                      {PLATFORM_MENU_ITEMS.map((item) => {
                        const Icon = item.icon;
                        const active = pathname === item.href;
                        return (
                          <li key={item.href}>
                            <Link
                              href={item.href}
                              onClick={closeAll}
                              className={`group/item flex cursor-pointer items-start gap-3 rounded-xl border px-2.5 py-2.5 transition-[background-color,border-color,box-shadow] duration-150 hover:border-white/16 hover:bg-[#24262d] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] focus-visible:border-white/18 focus-visible:bg-[#24262d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                                active
                                  ? "border-white/12 bg-[#1c1e23]"
                                  : "border-transparent"
                              }`}
                            >
                              <Icon
                                className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-colors duration-150 group-hover/item:text-[#ffa273]"
                                strokeWidth={1.65}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block text-[13px] leading-snug font-medium text-foreground transition-colors duration-150 group-hover/item:text-white">
                                  {item.label}
                                </span>
                                <span className="block text-muted-foreground transition-colors duration-150 text-xs/snug group-hover/item:text-[#c9c7c0]">
                                  {item.desc}
                                </span>
                              </span>
                              <ArrowRight
                                className="size-3.5 shrink-0 -translate-x-1 text-white/80 opacity-0 transition-[opacity,transform] duration-150 group-hover/item:translate-x-0 group-hover/item:opacity-100"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {/* Subtle vertical hairline divider */}
                  <div
                    aria-hidden="true"
                    className="hidden h-full w-px bg-white/8 md:block"
                  />

                  {/* Column 2: Compact airy Integrations list */}
                  <div className="flex flex-col">
                    <p className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">
                      Integrations
                    </p>

                    <ul className="grid grid-cols-2 gap-x-6 gap-y-0.5">
                      {FEATURED_INTEGRATIONS.map((item) => (
                        <li key={item.id}>
                          <Link
                            href="/integrations"
                            onClick={closeAll}
                            className="group/int flex cursor-pointer items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-2 text-[13px] font-medium whitespace-nowrap text-foreground/85 transition-[background-color,border-color,color,box-shadow] duration-150 hover:border-white/16 hover:bg-[#24262d] hover:text-white hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] focus-visible:border-white/18 focus-visible:bg-[#24262d] focus-visible:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            <span
                              style={{ color: item.tint }}
                              className="flex size-4 shrink-0 items-center justify-center transition-transform duration-150 group-hover/int:scale-110"
                            >
                              <BrandMark id={item.id} className="size-4" />
                            </span>
                            <span>{item.name}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-auto pt-3">
                      <Link
                        href="/integrations"
                        onClick={closeAll}
                        className="group/all inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-transparent px-2.5 py-1.5 text-[13px] font-medium text-foreground/90 transition-[background-color,border-color,color] duration-150 hover:border-white/16 hover:bg-[#24262d] hover:text-white focus-visible:border-white/18 focus-visible:bg-[#24262d] focus-visible:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <span>All integrations</span>
                        <ArrowRight
                          className="size-3.5 transition-transform duration-200 group-hover/all:translate-x-1"
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                      </Link>
                    </div>
                  </div>

                  {/* Column 3 (lg+): Wider Featured Platform Overview card */}
                  <div className="hidden lg:block">
                    <PlatformNavCard onNavigate={closeAll} />
                  </div>
                </div>

                {/* Tablet (md only): compact Platform Overview card below the two columns */}
                <div className="mt-4 lg:hidden">
                  <PlatformNavCard compact onNavigate={closeAll} />
                </div>
              </div>
            </motion.div>
          ) : null}

          {openMenu === "resources" ? (
            <motion.div
              key="resources-menu"
              id="stepfield-resources-menu"
              onMouseEnter={() => openDesktopMenu("resources")}
              onMouseLeave={scheduleCloseMenu}
              initial={
                reducedMotion ? false : { opacity: 0, y: -8, scale: 0.985 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -6, scale: 0.985 }
              }
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="absolute top-full left-1/2 hidden w-[min(600px,calc(100vw-32px))] -translate-x-1/2 pt-2.5 md:block"
            >
              <div className="rounded-[22px] border border-white/12 bg-[#111214] p-5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_32px_84px_-18px_rgba(0,0,0,0.94)] sm:p-6">
                <div className="grid grid-cols-3 gap-x-5">
                  {RESOURCES_GROUPS.map((group) => (
                    <div key={group.title} className="flex flex-col">
                      <p className="px-2.5 pb-2.5 text-xs font-medium text-muted-foreground">
                        {group.title}
                      </p>
                      <ul className="flex flex-col gap-1">
                        {group.items.map((item) => {
                          const Icon = item.icon;
                          const active = pathname === item.href;
                          return (
                            <li key={item.href}>
                              <Link
                                href={item.href}
                                onClick={closeAll}
                                className={`group/item flex cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2.5 text-[14px] font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 hover:border-white/16 hover:bg-[#24262d] hover:text-white hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] focus-visible:border-white/18 focus-visible:bg-[#24262d] focus-visible:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                                  active
                                    ? "border-white/12 bg-[#1c1e23] text-white"
                                    : "border-transparent text-foreground/90"
                                }`}
                              >
                                <Icon
                                  className="size-4 shrink-0 text-muted-foreground transition-colors duration-150 group-hover/item:text-[#ffa273]"
                                  strokeWidth={1.65}
                                  aria-hidden="true"
                                />
                                <span>{item.label}</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </header>
  );
}
