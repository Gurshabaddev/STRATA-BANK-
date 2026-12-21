import { sample } from "../scripts/demo.mjs";
import { inbox } from "../scripts/code.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile();
const { ADMIN_URL } = process.env;
const pool = new pg.Pool({ connectionString: ADMIN_URL });
after(() => pool.end());
const url = process.env.TEST_API || "http://127.0.0.1:8080/api/";
const origin = "http://localhost:5174";
function client() {
  let cookie = "";
  return async (path, b = {}, opts = {}) => {
    const r = await fetch(url + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Strata": "1",
        origin,
        cookie,
        ...opts,
      },
      body: JSON.stringify(b),
    });
    const cookies = r.headers.getSetCookie();
    if (cookies.length) cookie = cookies.map((c) => c.split(";")[0]).join("; ");
    return { status: r.status, data: await r.json(), cookie };
  };
}
const credentials = (login = "customer54", portal = "personal") => ({
  login,
  portal,
  password: sample(login).password,
});
const signin = async (call, name, portal) => {
  const a = await call("login", credentials(name, portal));
  assert.equal(a.status, 200);
  const b = await call("verify", {
    challenge: a.data.challenge,
    code: inbox(a.data.delivery),
  });
  assert.equal(b.status, 200);
  return b;
};
test("native API health, CSRF and anonymous rejection", async () => {
  assert.equal((await (await fetch(url + "health")).json()).ok, true);
  assert.equal((await client()("dashboard")).status, 401);
  assert.equal(
    (
      await client()("login", credentials(), {
        origin: "https://example.invalid",
      })
    ).status,
    403,
  );
});
test("Argon2id credentials, OTP retry and replay", async () => {
  const {
    rows: [user],
  } = await pool.query(
    "select password_hash,pin_hash from users where login='customer54'",
  );
  for (const hash of Object.values(user)) assert.match(hash, /^\$argon2id\$/);
  const call = client(),
    { data: a } = await call("login", credentials());
  assert.equal(a.demoCode, undefined);
  const check = (code) => call("verify", { challenge: a.challenge, code });
  assert.equal((await check("bad")).status, 401);
  assert.equal((await check(inbox(a.delivery))).status, 200);
  assert.equal((await check(inbox(a.delivery))).status, 401);
  const b = (await call("login", credentials("customer58"))).data;
  for (let i = 0; i < 4; i++)
    assert.equal(
      (await call("verify", { challenge: b.challenge, code: "bad" })).status,
      401,
    );
  assert.equal(
    (await call("verify", { challenge: b.challenge, code: inbox(b.delivery) }))
      .status,
    429,
  );
});
test("lockout after five bad passwords", async () => {
  const call = client(),
    user = credentials("customer60");
  try {
    for (let i = 0; i < 5; i++)
      assert.equal(
        (await call("login", { ...user, password: "incorrect" })).status,
        401,
      );
    assert.equal((await call("login", user)).status, 429);
  } finally {
    await pool.query(
      "update users set failures=0,locked_until=null where login='customer60'",
    );
  }
});
test("rotating cookie, PIN, permission check, logout revocation", async () => {
  const call = client(),
    first = await signin(call, "customer56");
  assert.equal((await call("dashboard")).data.me.role, "Customer");
  assert.equal((await call("refresh")).status, 200);
  assert.equal(
    (await client()("refresh", {}, { cookie: first.cookie })).status,
    401,
  );
  const b = { op: "config", data: { alerts: true, id: 10 }, key: randomUUID() };
  assert.equal((await call("command", { ...b, pin: "bad" })).status, 403);
  assert.equal(
    (await call("command", { ...b, pin: sample("customer56").pin })).status,
    422,
  );
  await call("logout");
  assert.equal(
    (await client()("dashboard", {}, { cookie: first.cookie })).status,
    401,
  );
});
test("role-specific dashboards and tenant restrictions over HTTP", async () => {
  for (const [login, portal] of [
    ["admin1", "staff"],
    ["manager1", "staff"],
    ["employee1", "staff"],
    ["accountant", "business"],
  ]) {
    const call = client();
    await signin(call, login, portal);
    const d = await call("dashboard", { org: portal === "business" ? 1 : 0 });
    assert.equal(d.status, 200);
    assert.equal(d.data.me.portal, portal);
    assert.equal((await call("dashboard", { org: 3 })).status, 422);
  }
});

test("restricted worker heartbeat and deferred journal validation", async () => {
  const db = await pool.connect();
  try {
    await db.query("begin");
    await db.query("set local role strata");
    const heartbeat = await db.query(
      "select exists(select from worker_status where name='scheduler' and heartbeat>clock_timestamp()-interval '45 seconds') alive",
    );
    assert.equal(heartbeat.rows[0].alive, true);
    const branch = await db.query(
      "select id from users where login='employee1'",
    );
    const state = (await db.query("select dashboard(1,null) as d")).rows[0].d;
    const account = state.accounts.find(
      (a) => a.kind === "Savings" && a.status === "Active",
    );
    assert.ok(account);
    const instruction = {
      account: account.id,
      amount: "100",
      kind: "Cash deposit",
      note: "Rollback-only check",
    };
    await db.query("select bank_command($1,null,'cash',$2,$3)", [
      branch.rows[0].id,
      instruction,
      randomUUID(),
    ]);
    await db.query("set constraints all immediate");
    const later = (await db.query("select dashboard(1,null) as d")).rows[0].d;
    assert.equal(
      BigInt(later.accounts.find((a) => a.id === account.id).balance),
      BigInt(account.balance) + 100n,
    );
    await assert.rejects(db.query("select 1 from ledger_entries limit 1"), {
      code: "42501",
    });
  } finally {
    await db.query("rollback");
    db.release();
  }
});
