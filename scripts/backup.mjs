// Local Windows backup and non-destructive restore verification.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
process.loadEnvFile();
const conn = new pg.Client({ connectionString: process.env.ADMIN_URL });
const name = "strata_" + Date.now() + ".dump",
  path = resolve(".local", name);
const run = (tool, ...args) =>
  execFileSync(
    resolve(".local/ucrt64/bin/" + tool + ".exe"),
    ["-h", "127.0.0.1", "-p", "55432", "-U", "postgres", ...args],
    {
      env: { ...process.env, PGPASSWORD: process.env.POSTGRES_PASSWORD },
      stdio: "inherit",
    },
  );
await conn.connect();
try {
  run("pg_dump", "-Fc", "-f", path, "postgres");
  const db = "strata_verify_" + randomUUID().replaceAll("-", "");
  await conn.query("CREATE DATABASE " + db);
  try {
    run(
      "pg_restore",
      "--single-transaction",
      "--exit-on-error",
      "-d",
      db,
      path,
    );
    const url = new URL(process.env.ADMIN_URL);
    url.pathname = "/" + db;
    const restored = new pg.Client({ connectionString: url.href });
    await restored.connect();
    try {
      const {
        rows: [stats],
      } = await restored.query(
        "select count(*) total,count(*) filter(where legs<>2 or net<>0) broken,(select sum(debit::numeric-credit::numeric) from trial_balance) delta from reconciliation",
      );
      console.log("Restore", stats);
      if (stats.broken !== "0" || stats.total === "0" || stats.delta !== "0")
        throw Error("Reconciliation failed");
    } finally {
      await restored.end();
    }
  } finally {
    await conn.query("DROP DATABASE " + db);
  }
  await conn.query("insert into backup_status(filename) values($1)", [name]);
  console.log("Verified snapshot in .local/" + name);
} finally {
  await conn.end();
}
