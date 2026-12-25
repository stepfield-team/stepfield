export interface BlogPost {
  slug: string;
  title: string;
  summary: string;
  category: string;
  readTime: string;
  date: string;
  body: string[];
}

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "one-release-graph",
    title: "Why multi-provider stacks need one release graph",
    summary:
      "When frontend deploys live on Vercel, APIs on Render or Railway, and Postgres on Supabase or Neon, outages hide in the seams between dashboards.",
    category: "Architecture",
    readTime: "4 min read",
    date: "Dec 2026",
    body: [
      "Modern teams rarely run everything inside one cloud account. A typical production app pairs a Vercel or Netlify frontend with a Render, Railway, or Fly.io backend, Postgres on Supabase or Neon, Redis on Upstash, durable jobs on Inngest or Trigger.dev, and DNS managed in Cloudflare.",
      "When latency spikes or a webhook starts returning 502s, every provider tab tells only its slice of the story. The frontend shows a slow upstream call, the API shows exhausted pool slots, and the actual change sits in a pull request merged three minutes earlier.",
      "Stepfield maps those separate accounts into one live release graph without requiring migration or write access. Deployments, redacted log streams, DNS checks, and background job queues share one timeline tied directly to commit SHAs.",
    ],
  },
  {
    slug: "read-only-mcp-production",
    title: "Why Stepfield is strictly read-only by architecture",
    summary:
      "Minimal read-only OAuth scopes, zero environment-variable reads, and read-only Remote MCP tools keep production observable without adding a write blast radius.",
    category: "MCP & Safety",
    readTime: "5 min read",
    date: "Dec 2026",
    body: [
      "Connecting Claude Code, OpenAI Codex, or Cursor directly to raw cloud admin tokens turns a helpful debugging session into an unnecessary blast radius. One misread prompt can restart the wrong service or expose a live secret.",
      "Stepfield places a strictly read-only analytical control plane and OAuth 2.1 Remote MCP endpoint (api.stepfield.dev/mcp) above your existing providers. Every connector requests only minimal read-only metadata, deployment, and log scopes—never write permissions and never environment variables.",
      "Your coding agents get instant access to live topology, redacted logs, unified analytics, release traces, and spend summaries so you can ship fixes confidently through your normal CI/CD flow—while every query is recorded in a trigger-guarded audit.audit_events table.",
    ],
  },
  {
    slug: "cloudflare-dns-only-scope",
    title: "Scoping Cloudflare strictly to read-only DNS and TLS checks",
    summary:
      "How Stepfield monitors domain routing drift, A/AAAA/CNAME records, and SSL verification without requesting DNS writes, Workers, R2, or broad account access.",
    category: "Security",
    readTime: "3 min read",
    date: "Dec 2026",
    body: [
      "DNS misconfigurations cause silent outages—an expired verification record, a stale CNAME after moving hosts, or a TLS renewal snag across preview domains. Teams want visibility into those records without granting wide-open cloud credentials.",
      "Stepfield scopes Cloudflare integrations strictly to read-only DNS inspection: zone record status (A, AAAA, CNAME, TXT), proxy state, and SSL/TLS health verification. DNS writes, Workers, R2, and account billing permissions are never requested or stored.",
      "If a routing mismatch appears after a deploy on Vercel, Render, Railway, Fly.io, or Netlify, Stepfield links it straight to the affected domain on your Infra Board so your team can correct it cleanly inside Cloudflare.",
    ],
  },
];
