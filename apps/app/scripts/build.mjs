import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = resolve(appDir, "node_modules/vite/bin/vite.js");

const result = spawnSync(
  process.execPath,
  [viteBin, "build", ...process.argv.slice(2)],
  {
    cwd: appDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
    },
  },
);

process.exit(result.status ?? 1);
