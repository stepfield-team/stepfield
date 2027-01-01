import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { z } from "zod";
import { alertRule, type AlertRule } from "@stepfield/contracts";
import { buildVaultAad, decryptSecret } from "@stepfield/crypto";
import { and, eq } from "@stepfield/db/operators";
import { monitors, projectServices, projects } from "@stepfield/db/schema";
import type { ApiServices } from "../context";
import { evaluateRule, metricExpression } from "../lib/monitoring";

export function validDestination(channel: AlertRule["channel"], value: string) {
  if (channel === "email") return z.email().safeParse(value).success;
  if (channel === "pagerduty") return /^[\da-zA-Z]{32}$/.test(value);
  try {
    const u = new URL(value);
    if (
      u.protocol !== "https:" ||
      u.port ||
      u.username ||
      u.password ||
      u.hash ||
      !u.hostname.includes(".") ||
      isIP(u.hostname)
    )
      return false;
    if (channel === "slack")
      return u.hostname === "hooks.slack.com" && u.pathname.startsWith("/services/");
    if (channel === "discord")
      return u.hostname === "discord.com" && u.pathname.startsWith("/api/webhooks/");
    return true;
  } catch {
    return false;
  }
}

async function postPublic(url: URL, body: unknown) {
  // Resolve once, pin a public address and keep TLS verification against the original name.
  // Reject redirects, private/link-local ranges, IP literals and nonstandard ports.
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some((a) => ipaddr.parse(a.address).range() !== "unicast"))
    throw new Error("Destination unavailable");
  await new Promise<void>((resolve, reject) => {
    const req = request(
      {
        hostname: addresses[0].address,
        servername: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: "POST",
        agent: false,
        headers: { Host: url.hostname, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(6000),
      },
      (res) => {
        res.resume();
        const code = res.statusCode ?? 0;
        if (code >= 200 && code < 300) resolve();
        else reject(new Error("Delivery failed"));
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

async function notify(
  api: ApiServices,
  m: typeof monitors.$inferSelect,
  rule: AlertRule,
  state: "firing" | "resolved",
  value: number,
) {
  if (!m.destination || !api.kekRing) throw new Error("No destination");
  const to = decryptSecret(
    m.destination,
    buildVaultAad({ organizationId: m.organizationId, provider: "alert", externalAccountId: m.id }),
    api.kekRing,
  );
  if (!validDestination(rule.channel, to)) throw new Error("Invalid destination");
  const text = `Stepfield · ${state} · ${m.name} · ${rule.metric} = ${Number(value.toPrecision(5))}`;
  if (rule.channel === "email") {
    if (!api.emailSender) throw new Error("Email disabled");
    const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return api.emailSender.sendRendered({
      to,
      email: { subject: `Stepfield alert ${state}`, html: `<p>${escaped}</p>`, text },
    });
  }
  if (rule.channel === "pagerduty")
    return postPublic(new URL("https://events.pagerduty.com/v2/enqueue"), {
      routing_key: to,
      event_action: state === "firing" ? "trigger" : "resolve",
      dedup_key: m.id,
      payload: { summary: text, source: "Stepfield", severity: "warning" },
    });
  return postPublic(
    new URL(to),
    rule.channel === "slack"
      ? { text: text.replace(/[<>&]/g, ""), mrkdwn: false }
      : rule.channel === "discord"
        ? { content: text, allowed_mentions: { parse: [] } }
        : { id: m.id, state, metric: rule.metric, value, text },
  );
}

export interface SloBurnRateEvaluation {
  firing: boolean;
  tier: "fast_burn" | "slow_burn" | "healthy";
  errorBudgetRatio: number;
  fastBurnRate: number;
  slowBurnRate: number;
}

/**
 * Multi-window Google SRE burn-rate evaluator (`1h/5m` > 14.4x fast burn,
 * `6h/30m` > 6x slow burn) to avoid noisy single-bucket paging.
 */
export function evaluateSloBurnRate(args: {
  targetAvailabilityPct: number;
  shortErrRatePct: number; // e.g. 5m
  mediumErrRatePct: number; // e.g. 1h
  longErrRatePct: number; // e.g. 6h
  halfHourErrRatePct?: number; // e.g. 30m
}): SloBurnRateEvaluation {
  const errorBudgetRatio = Math.max(0.0001, (100 - args.targetAvailabilityPct) / 100);
  const fastBurnRate = Math.min(args.shortErrRatePct / 100, args.mediumErrRatePct / 100) / errorBudgetRatio;
  const slowLong = args.longErrRatePct / 100;
  const slowShort = (args.halfHourErrRatePct ?? args.mediumErrRatePct) / 100;
  const slowBurnRate = Math.min(slowShort, slowLong) / errorBudgetRatio;
  if (fastBurnRate >= 14.4) {
    return { firing: true, tier: "fast_burn", errorBudgetRatio, fastBurnRate, slowBurnRate };
  }
  if (slowBurnRate >= 6.0) {
    return { firing: true, tier: "slow_burn", errorBudgetRatio, fastBurnRate, slowBurnRate };
  }
  return { firing: false, tier: "healthy", errorBudgetRatio, fastBurnRate, slowBurnRate };
}

export async function evaluateAlerts(api: ApiServices) {
  const vm = api.telemetry.vm;
  if (!vm.isConfigured()) return;
  const rules = await api.db
    .select({ m: monitors, serviceId: projectServices.serviceId })
    .from(monitors)
    .innerJoin(
      projectServices,
      and(
        eq(monitors.linkId, projectServices.id),
        eq(monitors.organizationId, projectServices.organizationId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projectServices.projectId, projects.id),
        eq(monitors.organizationId, projects.organizationId),
      ),
    )
    .where(and(eq(monitors.kind, "rule"), eq(projects.status, "active")));
  const run = async () => {
    for (let row = rules.pop(); row; row = rules.pop()) {
      const { m, serviceId } = row;
      if (!(await api.redis.set("alerts:evaluate:" + m.id, "1", "EX", 55, "NX"))) continue;
      try {
        const rule = alertRule.parse(m.config);
        const now = Math.floor(Date.now() / 60000) * 60000;
        const expression = metricExpression(m.organizationId, serviceId, rule);
        const data = await vm.queryRange(
          expression,
          now - (60 + rule.minutes) * 60000,
          now,
          60,
          true,
        );
        const samples = data[0]?.values ?? [];
        const result = evaluateRule(rule, samples, now);
        const active = m.state === "firing" || m.state === "recovery_failed";
        if (result === "unknown") continue;
        let state: string = result;
        if (active && result === "pending") continue;
        if ((result === "firing" && !active) || (result === "resolved" && active)) {
          try {
            await notify(api, m, rule, result, samples.at(-1)![1]);
          } catch {
            state = active ? "recovery_failed" : "delivery_failed";
          }
        }
        await api.db
          .update(monitors)
          .set({ state, lastSeen: new Date() })
          .where(and(eq(monitors.id, m.id), eq(monitors.organizationId, m.organizationId)));
      } catch {
        console.warn("Alert evaluation unavailable", m.id);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, run));
}
