// Verify the logical backup on a separate, disposable loopback cluster.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, realpathSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { withCluster } from "./temporary-cluster.mjs";
import pg from "pg";
const base = realpathSync(".local");
const file = readdirSync(base)
  .filter((f) => /^strata_\d+\.dump$/.test(f))
  .sort()
  .at(-1);
assert.ok(file, "Run node scripts/backup.mjs first");
await withCluster(
  resolve(base, "pg/native/bin"),
  55439,
  async ({ port, password }) => {
    const db = new pg.Client({
      host: "127.0.0.1",
      port,
      database: "postgres",
      user: "postgres",
      password,
    });
    await db.connect();
    try {
      await db.query("CREATE ROLE strata NOLOGIN");
      execFileSync(
        join(base, "ucrt64/bin/pg_restore.exe"),
        [
          "-h",
          "127.0.0.1",
          "-p",
          String(port),
          "-U",
          "postgres",
          "-d",
          "postgres",
          "--exit-on-error",
          "--single-transaction",
          join(base, file),
        ],
        {
          windowsHide: true,
          stdio: "inherit",
          env: { ...process.env, PGPASSWORD: password },
        },
      );
      const {
        rows: [row],
      } = await db.query(
        "select count(*) total,count(*) filter(where net<>0 or legs<>2) broken,(select sum(debit::numeric-credit::numeric) from trial_balance) delta from reconciliation",
      );
      assert.ok(Number(row.total) > 0);
      assert.equal(row.broken, "0");
      assert.equal(row.delta, "0");
      // Run the same reconciliation and session invalidation as the container restore.
      await db.query(readFileSync("infra/backups/verify.sql", "utf8"));
      const open = await db.query(
        "select count(*) from sessions where not revoked",
      );
      assert.equal(open.rows[0].count, "0");
      const snapshot = (await db.query("select dashboard(1,null) d")).rows[0].d;
      assert.equal(snapshot.me.login, "customer1");
      assert.ok(snapshot.accounts.length > 0);
      await assert.rejects(
        db.query("update ledger_entries set paise=0 where false"),
        /permission denied/,
      );
      console.log(
        "Independent cluster restore, session invalidation, application read and journal permissions passed",
        row,
      );
    } finally {
      await db.end();
    }
  },
);
