// Exercise the migration and core service against the Compose database major version.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { withCluster } from "./temporary-cluster.mjs";

const node = (args, env = process.env) =>
  execFileSync(process.execPath, args, {
    env,
    stdio: "inherit",
    windowsHide: true,
  });
const bin = resolve(".local/pg17/native/bin");
if (!existsSync(join(bin, "postgres.exe")))
  node(["scripts/tools.mjs", "--postgres17"]);
const version = execFileSync(join(bin, "postgres.exe"), ["--version"], {
  encoding: "utf8",
  windowsHide: true,
});
assert.match(version, /PostgreSQL\) 17\./);
console.log(version.trim());
process.loadEnvFile();
await withCluster(bin, 55437, async ({ port, password }) => {
  const app = randomBytes(32).toString("hex");
  const env = {
    ...process.env,
    ADMIN_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
    DATABASE_URL: `postgresql://strata:${app}@127.0.0.1:${port}/postgres`,
    APP_PASSWORD: app,
    POSTGRES_PASSWORD: password,
  };
  node(
    [
      "--test",
      "--test-concurrency=1",
      "tests/bank.test.mjs",
      "tests/products.test.mjs",
    ],
    env,
  );
  node(["tests/isolated.mjs", ...process.argv.slice(2)], env);
});
