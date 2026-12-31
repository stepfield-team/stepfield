import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "../..");

function readDeps(pkgPath) {
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  return [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ].filter((name) => !name.startsWith("@stepfield/"));
}

const external = Array.from(
  new Set([
    ...readDeps(resolve(__dirname, "package.json")),
    ...readDeps(resolve(rootDir, "packages/ai/package.json")),
    ...readDeps(resolve(rootDir, "packages/auth/package.json")),
    ...readDeps(resolve(rootDir, "packages/db/package.json")),
    ...readDeps(resolve(rootDir, "packages/crypto/package.json")),
    ...readDeps(resolve(rootDir, "packages/contracts/package.json")),
    ...readDeps(resolve(rootDir, "packages/connectors/package.json")),
    ...readDeps(resolve(rootDir, "packages/telemetry/package.json")),
    "@better-auth/cimd/node",
    "better-auth/plugins",
    "better-auth/plugins/access",
    "better-auth/plugins/admin/access",
    "better-auth/plugins/organization/access",
    "better-auth/client/plugins",
    "better-auth/react",
    "drizzle-orm/node-postgres",
    "drizzle-orm/node-postgres/migrator",
    "drizzle-orm/pg-core",
    "hono/cors",
    "hono/streaming",
    "inngest/hono",
  ]),
);

await build({
  entryPoints: [resolve(__dirname, "src/index.ts")],
  outfile: resolve(__dirname, "dist/index.js"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external,
  logLevel: "info",
});
