import assert from "node:assert/strict";
import { test } from "node:test";
import { OverviewPulseSchema } from "@stepfield/contracts";
import {
  deployments,
  incidents,
  organizationSubscriptions,
  projectServices,
  services,
  syntheticProbes,
} from "@stepfield/db/schema";
import type { ApiServices } from "./context";
import { computeOverviewPulse } from "./routes/analytics";

function fixture(mapped: boolean, uptime: number[]) {
  const now = new Date(Date.now() - 60_000);
  const rows = new Map<unknown, unknown[]>([
    [organizationSubscriptions, []],
    [projectServices, mapped ? [{ projectId: "p", serviceId: "s" }] : []],
    [services, [{ id: "s", status: "healthy" }]],
    [
      deployments,
      [
        { provider: "railway", status: "ready", startedAt: now },
        { provider: "vercel", status: "error", startedAt: now },
        { provider: "vercel", status: "queued", startedAt: now },
        { provider: "inngest", status: "error", startedAt: now },
        { provider: "trigger_dev", status: "ready", startedAt: now },
      ],
    ],
    [incidents, [{ status: "resolved" }, { status: "open" }]],
    [
      syntheticProbes,
      [
        { checkedAt: now, ok: true },
        { checkedAt: now, ok: false },
        { checkedAt: new Date(now.getTime() - 10 * 86_400_000), ok: true },
      ],
    ],
  ]);
  const selectors: unknown[][] = [];
  const api = {
    db: {
      select: () => ({
        from(table: unknown) {
          const result = rows.get(table);
          assert.ok(result, "Unexpected SQL read on overview");
          return {
            where() {
              return Object.assign(Promise.resolve(result), {
                orderBy() {
                  return this;
                },
                limit(n: number) {
                  return result.slice(0, n);
                },
              });
            },
          };
        },
      }),
    },
    telemetry: {
      vm: {
        buildScopedSelector(...args: unknown[]) {
          selectors.push(args);
          return "uptime";
        },
        async queryRange() {
          if (!uptime.length) throw new Error("offline");
          return [{ values: uptime.map((value) => [now.getTime(), value]) }];
        },
      },
    },
  } as unknown as ApiServices;
  return { api, selectors };
}

test("overview reads only scoped uptime, excludes job runs and counts terminal deploys", async () => {
  const { api, selectors } = fixture(true, [99, 100]);
  const pulse = OverviewPulseSchema.parse(await computeOverviewPulse(api, "org", "p"));
  assert.deepEqual(selectors, [["sf_uptime_pct", "org", ["s"]]]);
  assert.deepEqual(pulse.kpis, {
    totalDeployments: 3,
    deploySuccessRate: 50,
    onlineServices: 1,
    totalServices: 1,
    openIncidents: 1,
    uptimePct: 99.5,
  });
  for (const status of ["ready", "building", "error"] as const) {
    assert.equal(
      pulse.series.deployments.reduce((sum, row) => sum + row[status], 0),
      1,
    );
  }
});

test("unmapped projects never fall back to organization-wide metrics", async () => {
  const { api, selectors } = fixture(false, [100]);
  const pulse = await computeOverviewPulse(api, "org", "p");
  assert.deepEqual(selectors, []);
  assert.equal(pulse.kpis.totalServices, 0);
  assert.equal(pulse.kpis.uptimePct, 50);
});

test("organization overview falls back to probes inside the window if metrics fail", async () => {
  const { api, selectors } = fixture(true, []);
  const pulse = await computeOverviewPulse(api, "org", null);
  assert.deepEqual(selectors, [["sf_uptime_pct", "org", undefined]]);
  assert.equal(pulse.kpis.uptimePct, 50);
});
