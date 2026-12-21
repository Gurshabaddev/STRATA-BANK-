import pg from "pg";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
process.loadEnvFile();
const db = new pg.Client({ connectionString: process.env.ADMIN_URL });
await db.connect();
try {
  const checks = await db.query(
    readFileSync("infra/monitoring/integrity.sql", "utf8"),
  );
  for (const result of checks) console.log(result.rows);
  assert.equal(checks[0].rowCount + checks[1].rowCount + checks[4].rowCount, 0);
  assert.equal(checks[5].rows[0].alive, true, "No current worker heartbeat");
  const meta = await db.query(
    "select (select count(*) from users) users,(select count(*) from accounts) accounts,(select count(*) from migrations) migrations, (select count(*) from transactions) journals, (select count(*) from notifications where not delivered) pending",
  );
  console.log(meta.rows);
  for (let port = 5173; port <= 5176; port++) {
    const base = "http://127.0.0.1:" + port;
    const r = await fetch(base);
    assert.equal(r.status, 200);
    const health = await fetch(base + "/api/health");
    assert.equal((await health.json()).ok, true);
    console.log(base, "OK");
  }
} finally {
  await db.end();
}
