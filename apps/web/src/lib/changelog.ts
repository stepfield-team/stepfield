export type ReleaseCategory =
  | "all"
  | "feature"
  | "improvement"
  | "integration"
  | "fix";

export type ReleaseTag = Exclude<ReleaseCategory, "all"> | "milestone";

export interface ChangelogItem {
  title: string;
  description: string;
}

export interface ChangelogSection {
  heading: "Added" | "Improved" | "Integrations" | "Fixed";
  items: ChangelogItem[];
}

export interface ChangelogRelease {
  version: string;
  slug: string;
  date: string;
  isoDate: string;
  title: string;
  summary?: string;
  tags: ReleaseTag[];
  sections: ChangelogSection[];
}

export const RELEASE_FILTER_TABS: { id: ReleaseCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "feature", label: "New feature" },
  { id: "improvement", label: "Improvement" },
  { id: "integration", label: "Integration" },
  { id: "fix", label: "Fix" },
];

export const RELEASE_TAG_LABELS: Record<ReleaseTag, string> = {
  feature: "New feature",
  improvement: "Improvement",
  integration: "Integration",
  fix: "Fix",
  milestone: "Milestone",
};

/**
 * Official post-launch releases go here in reverse chronological order
 * (newest first). Once v1.0.0 launches officially, add its entry below
 * and /changelog automatically renders the full searchable timeline.
 *
 * Example entry shape:
 * {
 *   version: "v1.0.0",
 *   slug: "stepfield-1-0-0",
 *   date: "January 2027",
 *   isoDate: "2027-01-15",
 *   title: "Stepfield 1.0.0",
 *   summary: "First public release of the Stepfield production operating layer.",
 *   tags: ["feature", "milestone"],
 *   sections: [
 *     {
 *       heading: "Added",
 *       items: [
 *         {
 *           title: "Live Infra Board",
 *           description: "Interactive multi-provider topology across connected stacks.",
 *         },
 *       ],
 *     },
 *   ],
 * }
 */
export const CHANGELOG_RELEASES: ChangelogRelease[] = [];

/** Scope summary shown cleanly in the timeline slot before v1.0.0 ships. */
export const UPCOMING_V1_SCOPE: ChangelogSection[] = [
  {
    heading: "Added",
    items: [
      {
        title: "Live Infra Board",
        description:
          "Interactive multi-provider topology mapping already-deployed apps, APIs, caches, queues, DNS zones, and databases without migration or write access.",
      },
      {
        title: "Unified & Project Analytics + AI Insights",
        description:
          "Combined workspace and per-project deployments, live SSE redacted log streams, traffic, errors, uptime, email, and cloud spend.",
      },
      {
        title: "Read-Only Remote MCP Layer",
        description:
          "OAuth 2.1 api.stepfield.dev/mcp endpoint exposing 6 strictly read-only analytical tools for Claude Code, OpenAI Codex, and Cursor.",
      },
    ],
  },
  {
    heading: "Integrations",
    items: [
      {
        title: "17 read-only, zero-migration connectors",
        description:
          "Vercel, Render, Railway, Fly.io, Netlify, Cloudflare (DNS read-only), GitHub (Metadata/Deployments/Actions read-only), Supabase, Neon, Upstash, Inngest, Trigger.dev, Sentry, Better Stack, PostHog, Google Analytics, and Resend.",
      },
    ],
  },
];
