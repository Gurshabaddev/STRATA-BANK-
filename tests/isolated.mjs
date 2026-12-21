import { nativeEnvironment } from "../scripts/native-env.mjs";
import { sample } from "../scripts/demo.mjs";
// End-to-end test with an isolated database, a fresh API process and synthetic users.
import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { inbox } from "../scripts/code.mjs";
import { setTimeout as sleep } from "node:timers/promises";
process.loadEnvFile();
const admin = new URL(process.env.ADMIN_URL),
  app = new URL(process.env.DATABASE_URL);
assert.equal(admin.hostname, "127.0.0.1");
const root = new pg.Client({ connectionString: admin.href });
const name = "strata_e2e_" + randomUUID().replaceAll("-", "");
await root.connect();
await root.query("create database " + name);
admin.pathname = app.pathname = "/" + name;
const url = "http://127.0.0.1:18084/api/",
  pin = sample("admin1").pin,
  db = new pg.Client({ connectionString: admin.href });
const env = {
  ...process.env,
  ADMIN_URL: admin.href,
  DATABASE_URL: app.href,
  STRATA_PORT: "18084",
};
let child;
const call = () => {
  let cookie = "";
  return async (path, body = {}, expected = 200) => {
    const resp = await fetch(url + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:5174",
        "X-Strata": "1",
        cookie,
      },
      body: JSON.stringify(body),
    });
    const data = await resp.json();
    assert.equal(resp.status, expected, path + " " + (data.error || ""));
    if (resp.headers.getSetCookie().length)
      cookie = resp.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
    return data;
  };
};
async function login(name, portal = "staff", password = sample(name).password) {
  const c = call(),
    a = await c("login", { login: name, portal, password });
  assert.equal(a.demoCode, undefined);
  await c("verify", { challenge: a.challenge, code: inbox(a.delivery) });
  c.pin = name.startsWith("trial_") ? pin : sample(name).pin;
  return c;
}
const command = (c, op, data, org = 0, expected = 200) =>
  c("command", { op, data, pin: c.pin, key: randomUUID(), org }, expected);
try {
  execFileSync(process.execPath, ["scripts/migrate.mjs"], {
    stdio: "inherit",
    env,
  });
  await db.connect();
  // Run deferred constraints under the real application role, before starting the API.
  const restricted = new pg.Client({ connectionString: app.href });
  await restricted.connect();
  try {
    await restricted.query("begin");
    const snapshot = (await restricted.query("select dashboard(1,null) d"))
      .rows[0].d;
    const loan = snapshot.loans[0];
    await restricted.query("select bank_command(1,null,'repay',$1,$2)", [
      { id: loan.id, instalment: loan.schedule[0].n },
      randomUUID(),
    ]);
    await restricted.query("set constraints all immediate");
    await restricted.query("rollback");
    await assert.rejects(
      restricted.query("select * from ledger_entries limit 1"),
      /permission denied/,
    );
    await assert.rejects(
      restricted.query("select product_snapshot(1,null)"),
      /permission denied/,
    );
    console.log("Deferred journal validation and private ledger grants passed");
  } finally {
    await restricted.end();
  }
  child = spawn(resolve("build/api.exe"), [], {
    env: nativeEnvironment("api", env),
    stdio: "inherit",
    windowsHide: true,
  });
  for (let n = 0; n < 50; n++) {
    if (child.exitCode != null) throw Error("Isolated API exited");
    if (
      await fetch(url + "health")
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await sleep(200);
  }
  const clerk = await login("employee1"),
    other = await login("employee2"),
    boss = await login("manager1"),
    adminUser = await login("admin1");
  const evidence =
    "data:text/plain;base64," +
    Buffer.from("Synthetic verification document").toString("base64");
  const application = await call()("apply", {
    name: "Test Person",
    email: "qa@example.invalid",
    product: "Savings",
    branch: 1,
    evidence,
  });
  const id = Number(application.message.match(/#(\d+)/)[1]);
  const verify = { id, decision: "Verify" };
  await command(clerk, "review", verify, 0, 422);
  await other("evidence", { id }, 422);
  assert.equal((await clerk("evidence", { id })).file, evidence);
  const record = (
    await db.query("select sealed from documents where request=$1", [id])
  ).rows[0];
  assert.ok(!record.sealed.includes(evidence.split(",")[1]));
  await command(clerk, "review", verify);
  await command(boss, "review", { id, decision: "Approve" });
  console.log(
    "Encrypted evidence, read-before-verification and branch boundary passed",
  );
  const pass = randomBytes(20).toString("hex"),
    access = {
      name: "Devika Trial",
      role: "Owner",
      login: "trial_owner",
      legal: "Trial Textiles",
      branch: 1,
      password: pass,
      newPin: pin,
      pin,
    };
  await boss("provision", { ...access, pin: boss.pin }, 422);
  await adminUser("provision", access);
  const owner = await login("trial_owner", "business", pass);
  const org = (await owner("dashboard")).organisations[0].id;
  const state = await owner("dashboard", { org });
  assert.equal(state.accounts.length, 1);
  await adminUser("provision", {
    ...access,
    login: "trial_approver",
    role: "Approver",
    company: org,
  });
  const approver = await login("trial_approver", "business", pass);
  await approver("issue-key", { org, pin, label: "Unauthorized" }, 422);
  const token = (
    await owner("issue-key", { org, pin, label: "Demo integration" })
  ).key;
  const use = () =>
    fetch(url + "feed", { headers: { authorization: "Bearer " + token } });
  const data = await (await use()).json();
  assert.equal(data.organisation, org);
  assert.equal(data.accounts[0].number, state.accounts[0].number);
  const kid = (await owner("dashboard", { org })).keys[0].id;
  await command(owner, "key_revoke", { id: kid }, org);
  assert.equal((await use()).status, 422);
  console.log("Company provisioning, scoped feed and revocation passed");
  const newPass = randomBytes(18).toString("hex");
  const prior = await call()("login", {
    portal: "business",
    login: "trial_owner",
    password: pass,
  });
  await owner("credentials", {
    current: pass,
    password: newPass,
    pin,
    newPin: pin,
  });
  await owner("dashboard", { org }, 401);
  await call()(
    "verify",
    { challenge: prior.challenge, code: inbox(prior.delivery) },
    401,
  );
  const current = await login("trial_owner", "business", newPass);
  await current("dashboard", { org });
  await adminUser("provision", {
    ...access,
    login: "trial_clerk",
    role: "Employee",
  });
  const trial = await login("trial_clerk", "staff", pass);
  const staff = (await trial("dashboard")).me;
  await command(adminUser, "restrict", {
    id: staff.id,
    kind: "cash",
    deny: true,
  });
  await trial("dashboard", {}, 401);
  const fresh = await login("trial_clerk", "staff", pass);
  await command(
    fresh,
    "cash",
    { account: 2, amount: "100", kind: "Cash deposit" },
    0,
    422,
  );
  console.log(
    "Credential rotation, pending challenge invalidation and permission revocation passed",
  );
  const times = [];
  for (let i = 0; i < 10; i++)
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        const t = performance.now();
        const page = await current("page", {
          org,
          section: "entries",
          q: "",
          limit: 50,
          account: 0,
          offset: 0,
        });
        assert.deepEqual(page, []);
        times.push(Math.round(performance.now() - t));
      }),
    );
  times.sort((a, b) => a - b);
  console.log(
    "80 scoped page reads, concurrency 8, median",
    times[39],
    "ms, p95",
    times[75],
    "ms",
  );
  if (process.argv.includes("--mobile"))
    await (await import("./mobile.mjs")).testWeb();
  const totals = await db.query(
    "select count(*) from reconciliation where net<>0 or legs<>2",
  );
  assert.equal(totals.rows[0].count, "0");
} finally {
  if (child && child.exitCode == null) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  await db.end();
  await root.query("drop database " + name);
  await root.end();
}
