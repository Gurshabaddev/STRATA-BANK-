import { seedAccess } from "./seed-access.mjs";
import pg from "pg";
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile();
const conn = new pg.Client({ connectionString: process.env.ADMIN_URL });
await conn.connect();
try {
  await conn.query("BEGIN");
  await conn.query(
    "CREATE TABLE IF NOT EXISTS migrations(name text primary key, at timestamptz default now())",
  );
  for (const f of fs
    .readdirSync("infra/postgres")
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (
      (await conn.query("select 1 from migrations where name=$1", [f])).rowCount
    )
      continue;
    console.log("Applying", f);
    await conn.query(fs.readFileSync("infra/postgres/" + f, "utf8"));
    await conn.query("insert into migrations(name) values($1)", [f]);
  }
  if (!/^[a-f0-9]{64}$/.test(process.env.APP_PASSWORD))
    throw Error("Expected generated APP_PASSWORD");
  if (
    !(await conn.query("select from pg_roles where rolname='strata'")).rowCount
  )
    await conn.query(
      "CREATE ROLE strata LOGIN PASSWORD '" + process.env.APP_PASSWORD + "'",
    );
  await conn.query(fs.readFileSync("infra/postgres/grants.inc", "utf8"));
  await seedAccess(conn);
  await conn.query("COMMIT");
  console.log(
    (
      await conn.query(
        "select (select count(*) from users) users, (select count(*) from accounts) accounts,count(*) journals,count(*) filter(where net<>0 or legs<>2) broken from reconciliation",
      )
    ).rows,
  );
} finally {
  await conn.end();
}
