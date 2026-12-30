import { get } from "node:http";
import { writeFile, rename } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { containerMetrics, type Stats } from "./stats.js";

// This container has no network and no ingest tokens. No user request can choose a Docker path.
async function docker(path: string) {
  return new Promise<string>((resolve, reject) => {
    get({ socketPath: "/var/run/docker.sock", path, signal: AbortSignal.timeout(8000) }, (res) => {
      let buf = "";
      res.on("error", reject);
      res.on("data", (chunk) => {
        buf += chunk;
        if (buf.length > 16 * 1024 * 1024) res.destroy(new Error("Response too large"));
      });
      res.on("end", () =>
        res.statusCode === 200 ? resolve(buf) : reject(new Error("Docker unavailable")),
      );
    }).on("error", reject);
  });
}
const names = (process.env.CONTAINERS ?? "")
  .split(",")
  .map((n) => n.trim())
  .filter(Boolean);
if (!names.length || names.some((n) => !/^[-a-zA-Z0-9_.]+\*?$/.test(n)))
  throw new Error("Set CONTAINERS to exact names or prefixes ending in *");
const nameFilter = names.map(
  (name) => "^/" + name.replaceAll(".", "\\.").replace(/\*$/, ".*") + "$",
);
const listPath =
  "/containers/json?filters=" + encodeURIComponent(JSON.stringify({ name: nameFilter }));
const last = new Map<string, { ts: number; stats: Stats }>();
let since = Math.floor(Date.now() / 1000);
for (;;) {
  try {
    const all = JSON.parse(await docker(listPath)) as {
      Id: string;
      Names: string[];
      Created: number;
    }[];
    const until = Math.floor(Date.now() / 1000);
    const changes = !all.length
      ? []
      : (
          await docker(
            "/events?since=" +
              since +
              "&until=" +
              until +
              "&filters=" +
              encodeURIComponent(
                JSON.stringify({
                  type: ["container"],
                  event: ["start", "oom"],
                  container: all.map((r) => r.Id),
                }),
              ),
          )
        )
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { id: string; Action: string; timeNano: number })
          .filter((e) => e.timeNano / 1e9 >= since && e.timeNano / 1e9 < until);
    const data: Record<string, Record<string, number>> = Object.create(null);
    const active = new Set<string>();
    await Promise.allSettled(
      names.map(async (name) => {
        const row = all
          .filter((r) =>
            r.Names.some((alias) =>
              name.endsWith("*")
                ? alias.slice(1).startsWith(name.slice(0, -1))
                : alias === "/" + name,
            ),
          )
          .sort((a, b) => b.Created - a.Created)[0];
        if (!row || !/^[a-f0-9]{64}$/.test(row.Id)) return;
        active.add(row.Id);
        const stats = JSON.parse(
          await docker("/containers/" + row.Id + "/stats?stream=false&one-shot=true"),
        ) as Stats;
        const prev = last.get(row.Id),
          ts = Date.now();
        const points = containerMetrics(stats, prev?.stats, (ts - (prev?.ts ?? ts)) / 1000);
        points.sf_compute_oom_events = changes.filter(
          (e) => e.id === row.Id && e.Action === "oom",
        ).length;
        points.sf_compute_restarts = changes.filter(
          (e) => e.id === row.Id && e.Action === "start" && row.Created < since,
        ).length;
        data[name] = points;
        last.set(row.Id, { ts, stats });
      }),
    );
    for (const id of last.keys()) if (!active.has(id)) last.delete(id);
    await writeFile("/metrics/.next", JSON.stringify({ time: Date.now(), data }));
    await rename("/metrics/.next", "/metrics/current.json");
    since = until;
  } catch {
    console.warn("Docker statistics unavailable");
  }
  await sleep(15000);
}
