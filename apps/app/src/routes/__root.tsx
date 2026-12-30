import { Toaster } from "@stepfield/ui";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  useRouterState,
} from "@tanstack/react-router";
import { AppShell } from "~/components/app-shell";
import { AuthSplitForm } from "~/components/auth-split-shell";
import { ConsolePostHogProvider } from "~/components/posthog-provider";
import "~/styles.css";

const AUTH_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/workspace-setup",
  "/two-factor",
  "/reset-password",
  "/verify-email",
  "/invite",
  "/oauth",
];

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Stepfield Console" },
      { name: "theme-color", content: "#0a0a09" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/icon.svg" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Schibsted+Grotesk:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isStandalone = AUTH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  const isAuthSplit = pathname === "/sign-in" || pathname === "/sign-up";

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-KNS6WQLG" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer = window.dataLayer || [];\nfunction gtag(){dataLayer.push(arguments);}\ngtag('js', new Date());`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('sf-theme')||'dark';var r=t==='system'?(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):t;document.documentElement.dataset.theme=r;if(localStorage.getItem('sf-reduce-motion')==='true'){document.documentElement.dataset.reduceMotion='true';}}catch(e){}})();`,
          }}
        />
      </head>
      <body
        suppressHydrationWarning
        className="bg-background text-foreground antialiased"
      >
        <QueryClientProvider client={queryClient}>
          <ConsolePostHogProvider>
            {isAuthSplit ? (
              <AuthSplitForm initialMode={pathname === "/sign-up" ? "signup" : "signin"} />
            ) : isStandalone ? (
              <Outlet />
            ) : (
              <AppShell>
                <Outlet />
              </AppShell>
            )}
            <Toaster />
          </ConsolePostHogProvider>
        </QueryClientProvider>
        <Scripts />
      </body>
    </html>
  );
}
