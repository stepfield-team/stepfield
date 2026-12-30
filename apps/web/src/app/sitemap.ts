import type { MetadataRoute } from "next";

const ROUTES = [
  "",
  "/platform",
  "/integrations",
  "/mcp",
  "/pricing",
  "/blog",
  "/changelog",
  "/contact",
  "/privacy",
  "/terms",
  "/refund",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return ROUTES.map((route) => ({
    url: `https://stepfield.dev${route}`,
    lastModified: now,
    changeFrequency: route === "" || route === "/changelog" ? "weekly" : "monthly",
    priority: route === "" ? 1 : 0.8,
  }));
}
