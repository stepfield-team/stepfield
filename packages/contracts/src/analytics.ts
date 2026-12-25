import { z } from "zod";
import { ProviderIdSchema } from "./connections";

export const AnalyticsRangeSchema = z.enum(["24h", "7d", "30d"]);
export type AnalyticsRange = z.infer<typeof AnalyticsRangeSchema>;

export const AnalyticsCategorySchema = z.enum([
  "traffic",
  "errors",
  "uptime",
  "email",
  "database",
  "cache",
  "jobs",
]);
export type AnalyticsCategory = z.infer<typeof AnalyticsCategorySchema>;

export const DeploymentSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  ready: z.number().int(),
  error: z.number().int(),
  building: z.number().int(),
  stepfield: z.number().int(),
  github: z.number().int(),
});
export type DeploymentSeriesPoint = z.infer<typeof DeploymentSeriesPointSchema>;

export const TrafficSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  pageviews: z.number(),
  visitors: z.number(),
  sessions: z.number(),
});
export type TrafficSeriesPoint = z.infer<typeof TrafficSeriesPointSchema>;

export const ErrorSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  errors: z.number(),
  uptimePct: z.number().nullable(),
});
export type ErrorSeriesPoint = z.infer<typeof ErrorSeriesPointSchema>;

export const EmailSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  delivered: z.number(),
  bounced: z.number(),
});
export type EmailSeriesPoint = z.infer<typeof EmailSeriesPointSchema>;

export const SpendProviderRowSchema = z.object({
  provider: ProviderIdSchema,
  amountCents: z.number().int(),
  currency: z.string(),
});
export type SpendProviderRow = z.infer<typeof SpendProviderRowSchema>;

export const ProjectAnalyticsRowSchema = z.object({
  projectId: z.string(),
  name: z.string(),
  slug: z.string(),
  environment: z.string(),
  repoFullName: z.string().nullable(),
  providers: z.array(ProviderIdSchema),
  totalServices: z.number().int(),
  onlineServices: z.number().int(),
  deploymentsCount: z.number().int(),
  stepfieldDeploysCount: z.number().int(),
  deploySuccessRate: z.number().nullable(),
  latestDeploymentStatus: z.string().nullable(),
  latestDeploymentAt: z.string().nullable(),
  openIncidents: z.number().int(),
  pageviews: z.number().nullable(),
  errorEvents: z.number().nullable(),
  uptimePct: z.number().nullable(),
  spendCents: z.number().int().nullable(),
});
export type ProjectAnalyticsRow = z.infer<typeof ProjectAnalyticsRowSchema>;

export const AnalyticsSummarySchema = z.object({
  scope: z.enum(["organization", "project"]),
  organizationId: z.string(),
  projectId: z.string().nullable(),
  range: AnalyticsRangeSchema,
  generatedAt: z.string(),
  kpis: z.object({
    totalProjects: z.number().int(),
    totalDeployments: z.number().int(),
    stepfieldDeployments: z.number().int(),
    githubDeployments: z.number().int(),
    deploySuccessRate: z.number().nullable(),
    avgBuildSeconds: z.number().nullable(),
    onlineServices: z.number().int(),
    totalServices: z.number().int(),
    openIncidents: z.number().int(),
    pendingApprovals: z.number().int(),
    pageviews: z.number().nullable(),
    uniqueVisitors: z.number().nullable(),
    errorEvents: z.number().nullable(),
    unresolvedIssues: z.number().nullable(),
    uptimePct: z.number().nullable(),
    emailsDelivered: z.number().nullable(),
    emailBounceRate: z.number().nullable(),
    totalSpendCents: z.number().int().nullable(),
  }),
  connectedSignals: z.object({
    deployments: z.boolean(),
    traffic: z.array(ProviderIdSchema),
    errors: z.array(ProviderIdSchema),
    uptime: z.array(ProviderIdSchema),
    email: z.array(ProviderIdSchema),
    spend: z.array(ProviderIdSchema),
  }),
  series: z.object({
    deployments: z.array(DeploymentSeriesPointSchema),
    traffic: z.array(TrafficSeriesPointSchema),
    errors: z.array(ErrorSeriesPointSchema),
    email: z.array(EmailSeriesPointSchema),
    spendByProvider: z.array(SpendProviderRowSchema),
  }),
  projectBreakdown: z.array(ProjectAnalyticsRowSchema),
});
export type AnalyticsSummary = z.infer<typeof AnalyticsSummarySchema>;
