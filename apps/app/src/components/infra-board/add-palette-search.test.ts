import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DeployProviderCapability, ProviderId } from "@stepfield/contracts";
import {
  buildAddPaletteResults,
  ROOT_MENU_ITEMS,
  scoreSmartQuery,
} from "./add-palette-search";

function makeCapMap(
  overrides: Partial<Record<ProviderId, { connected?: boolean; hasDeployProfile?: boolean }>> = {},
) {
  const map = new Map<ProviderId, DeployProviderCapability>();
  const all: ProviderId[] = [
    "vercel",
    "render",
    "railway",
    "neon",
    "supabase",
    "upstash",
    "cloudflare_dns",
  ];
  for (const p of all) {
    const o = overrides[p] ?? {};
    map.set(p, {
      provider: p,
      connected: Boolean(o.connected),
      connectionId: o.connected ? `conn_${p}` : null,
      displayName: o.connected ? p : null,
      hasDeployProfile: Boolean(o.hasDeployProfile),
      canProvision: true,
      canDeploy: true,
      canSyncEnv: true,
      canReadEnv: true,
      canDestroy: true,
    });
  }
  return map;
}

describe("Infra Board smart-search Add palette", () => {
  it("shows clean Stepfield-native categories with available provider stacks at root", () => {
    const rows = buildAddPaletteResults({
      query: "",
      activeCategory: null,
      capByProvider: makeCapMap(),
      linkableResources: [],
    });
    assert.equal(rows.length, ROOT_MENU_ITEMS.length);
    assert.equal(rows[0]?.kind, "category");
    if (rows[0]?.kind === "category") {
      assert.equal(rows[0].title, "Web App");
      assert.deepEqual(rows[0].providers, ["vercel", "railway", "render"]);
    }
    const dbRow = rows.find((r) => r.kind === "category" && r.categoryId === "database");
    assert.ok(dbRow && dbRow.kind === "category");
    assert.deepEqual(dbRow.providers, ["neon", "supabase", "railway", "upstash"]);
  });

  it("matches databases, hosts, starters, and live linkable services on smart search 're'", () => {
    const rows = buildAddPaletteResults({
      query: "re",
      activeCategory: null,
      capByProvider: makeCapMap({ vercel: { connected: true, hasDeployProfile: true } }),
      linkableResources: [
        { id: "svc_1", name: "vibrant-perception / Redis", provider: "railway", kind: "cache" },
      ],
    });

    const labels = rows.map((r) =>
      r.kind === "category"
        ? r.title
        : r.kind === "service"
          ? `${r.parentLabel ?? ""}::${r.spec.title}`
          : r.kind === "blueprint"
            ? `${r.parentLabel}::${r.blueprint.title}`
            : `${r.parentLabel}::${r.resource.name}`,
    );

    assert.ok(labels.some((t) => t === "Database & Cache::Upstash Redis"));
    assert.ok(labels.some((t) => t === "Database & Cache::Neon Postgres"));
    assert.ok(labels.some((t) => t === "Web App::Vercel Web App"));
    assert.ok(labels.some((t) => t === "API or Worker::Render Web API"));
    assert.ok(labels.some((t) => t === "Link Existing::vibrant-perception / Redis"));
  });

  it("supports multi-word intent queries and typo-tolerant fuzzy matches", () => {
    const nextPg = buildAddPaletteResults({
      query: "next pg",
      activeCategory: null,
      capByProvider: makeCapMap(),
      linkableResources: [],
    });
    assert.ok(
      nextPg.some((r) => r.kind === "blueprint" && r.blueprint.id === "nextjs_postgres"),
    );

    assert.ok(
      scoreSmartQuery("pstgrs", {
        title: "Neon Postgres",
        keywords: ["postgresql", "database"],
      }) > 0,
    );
  });

  it("drills down into Database & Cache and gently prioritizes already-connected providers", () => {
    const rows = buildAddPaletteResults({
      query: "",
      activeCategory: "database",
      capByProvider: makeCapMap({
        supabase: { connected: true, hasDeployProfile: true },
      }),
      linkableResources: [],
    });
    assert.equal(rows.length, 7);
    assert.equal(rows[0]?.kind, "service");
    if (rows[0]?.kind === "service") {
      assert.equal(rows[0].spec.provider, "supabase");
      assert.equal(rows[0].deployReady, true);
    }
    assert.ok(
      rows.some((r) => r.kind === "service" && r.spec.id === "db-railway-postgres"),
    );
    assert.ok(
      rows.some((r) => r.kind === "service" && r.spec.id === "cache-railway-redis"),
    );
    assert.ok(
      rows.some((r) => r.kind === "service" && r.spec.id === "db-render-postgres"),
    );
    assert.ok(
      rows.some((r) => r.kind === "service" && r.spec.id === "cache-render-kv"),
    );
  });
});
