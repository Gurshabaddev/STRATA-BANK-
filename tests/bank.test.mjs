import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile();
const url = new URL(process.env.ADMIN_URL),
  root = new pg.Client({ connectionString: url.href });
const db = "strata_test_" + randomUUID().replaceAll("-", "");
url.pathname = "/" + db;
const pool = new pg.Pool({ connectionString: url.href });
const q = async (sql, values = []) => (await pool.query(sql, values)).rows;
const val = async (sql, params = []) =>
  Object.values((await q(sql, params))[0])[0];
const command = (u, o, op, b, key = randomUUID()) =>
  val("select bank_command($1,$2,$3,$4,$5)", [u, o, op, b, key]);
const dash = (u, o = null) => val("select dashboard($1,$2)", [u, o]);
let source, beneficiary, biz, ben, manager, employee, admin;
before(async () => {
  await root.connect();
  await root.query("create database " + db);
  for (const f of fs
    .readdirSync("infra/postgres")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await pool.query(fs.readFileSync("infra/postgres/" + f, "utf8"));
  const a = await dash(1),
    b = await dash(63, 1);
  source = a.accounts[0].id;
  beneficiary = a.beneficiaries[0].id;
  biz = b.accounts[0].id;
  ben = b.beneficiaries[0].id;
  [manager, employee, admin] = await Promise.all(
    ["manager1", "employee1", "admin1"].map((login) =>
      val("select id from users where login=$1", [login]),
    ),
  );
});
after(async () => {
  await pool.end();
  await root.query("drop database if exists " + db);
  await root.end();
});
const pay = (amount, extra = {}) => ({
  items: [
    { source, beneficiary, amount: String(amount), rail: "IMPS", ...extra },
  ],
});
test("seed and double entry constraints", async () => {
  assert.equal(
    await val("select count(*) from reconciliation where legs<>2 or net<>0"),
    "0",
  );
  assert.equal(await val("select count(*) from accounts"), "106");
  await assert.rejects(
    q("insert into transactions(rail,memo) values('Fake','')"),
    /double entry/,
  );
  await assert.rejects(q("update ledger_entries set paise=1"), /Immutable/);
  await assert.rejects(q("delete from audit_logs"), /Immutable/);
});
test("RBAC, branch, ownership, organisation and joint account isolation", async () => {
  await assert.rejects(dash(63, 3), /Organisation/);
  await assert.rejects(command(67, 1, "pay", pay(100)), /Permission/);
  await assert.rejects(
    command(1, null, "rate", { id: 50, kind: "Fixed" }),
    /Permission/,
  );
  await assert.rejects(command(2, null, "pay", pay(10)), /permission/);
  const joint = (await dash(1)).accounts.find((a) => a.kind === "Joint");
  assert.equal(
    (await dash(6)).accounts.find((a) => a.id === joint.id).pay,
    false,
  );
  await assert.rejects(
    command(6, null, "pay", pay(10, { source: joint.id })),
    /permission/,
  );
  assert.ok((await dash(manager)).accounts.every((a) => a.branch === 1));
  await assert.rejects(
    command(employee, null, "cash", {
      account: (await dash(2)).accounts[0].id,
      kind: "Cash deposit",
      amount: "100",
    }),
    /counter/,
  );
});
test("idempotency and linked reversal", async () => {
  const key = randomUUID(),
    request = () => command(1, null, "pay", pay(1400), key);
  const [a, b] = await Promise.all([request(), request()]);
  assert.equal(a.message, b.message);
  assert.match(a.message, /^ST/);
  await assert.rejects(command(1, null, "pay", pay(2000), key), /Idempotency/);
  const undo = { ref: a.message, note: "Customer correction" };
  assert.match((await command(admin, null, "reverse", undo)).message, /^ST/);
  await assert.rejects(
    command(admin, null, "reverse", undo),
    /Invalid reversal/,
  );
});
test("cooling, failed transfers, transaction limits and fraud rules", async () => {
  const b = await val("select balance($1)", [source]);
  await q(
    "update beneficiaries set ready_at=now()+interval '1 minute' where id=$1",
    [beneficiary],
  );
  await assert.rejects(command(1, null, "pay", pay(5)), /cooling/);
  await q("update beneficiaries set ready_at=now() where id=$1", [beneficiary]);
  assert.match(
    (await command(1, null, "pay", pay(900000000))).message,
    /Insufficient/,
  );
  assert.match((await command(1, null, "pay", pay(51000000))).message, /limit/);
  assert.equal(await val("select balance($1)", [source]), b);
  const t = await command(1, null, "pay", pay(20000000));
  assert.equal(
    await val(
      "select count(*) from fraud_alerts f join transactions t on f.tx=t.id where t.ref=$1",
      [t.message],
    ),
    "1",
  );
});
test("two concurrent debits cannot overdraw", async () => {
  const a = (await dash(1)).accounts.find((a) => a.kind === "Joint");
  const res = await Promise.all(
    [1, 2].map(() => command(1, null, "pay", pay(1000000, { source: a.id }))),
  );
  assert.equal(res.filter((r) => r.message.startsWith("ST")).length, 1);
  assert.equal(await val("select balance($1)", [a.id]), "240000");
});
test("maker-checker enforces distinct approvers before posting", async () => {
  await command(61, 1, "policy", { id: 2 });
  const result = await command(
    61,
    1,
    "pay",
    pay(12345, { source: biz, beneficiary: ben }),
  );
  const id = Number(result.message.split("#")[1]);
  const approve = (u, o = 1) =>
    command(u, o, "check", { id, decision: "Approve" });
  await assert.rejects(approve(61), /Self-approval/);
  await assert.rejects(approve(62, 2), /not permitted/);
  await approve(62);
  await assert.rejects(approve(62), /Already reviewed/);
  assert.equal(
    await val("select count(*) from transactions where order_id=$1", [id]),
    "0",
  );
  assert.match((await approve(65)).message, /^ST/);
});
test("KYC, account opening, freeze and closure", async () => {
  const id = await val("select intake($1)", [
    {
      branch: 1,
      product: "Savings",
      name: "Test Applicant",
      email: "fake@example.invalid",
    },
  ]);
  const review = (u, decision, k = id) =>
    command(u, null, "review", { id: k, decision });
  await assert.rejects(review(manager, "Approve"), /review/);
  await review(employee, "Verify");
  await review(manager, "Approve");
  const a = await val(
    "select account from account_holders h join requests r on r.customer=h.customer where r.id=$1",
    [id],
  );
  for (const kind of ["Freeze", "Unfreeze", "Close"]) {
    await command(employee, null, "lifecycle", { account: a, kind });
    await review(manager, "Approve", await val("select max(id) from requests"));
  }
  assert.equal(
    await val("select status from accounts where id=$1", [a]),
    "Closed",
  );
  await command(employee, null, "lifecycle", {
    account: source,
    kind: "Close",
  });
  await assert.rejects(
    review(manager, "Approve", await val("select max(id) from requests")),
    /Outstanding/,
  );
});
test("integer interest, deposit redemption and EMI principal conservation", async () => {
  assert.equal(await val("select interest(100000,710,12)"), "7100");
  assert.equal(
    await val(
      "select count(*) from loans where amount<>(select sum(principal) from instalments where loan=loans.id)",
    ),
    "0",
  );
  await command(1, null, "deposit", {
    kind: "Fixed",
    account: source,
    amount: "100000",
    months: 12,
  });
  await q(
    "update deposits set start_date=current_date-interval '13 months' where account=(select max(account) from deposits)",
  );
  await q("select run_jobs()");
  assert.equal(await val("select balance(max(account)) from deposits"), "0");
  assert.equal(
    await val("select count(*) from reconciliation where net<>0 or legs<>2"),
    "0",
  );
});
test("scheduled instruction cancellation does not post", async () => {
  const due = await val("select (current_date+2)::text");
  assert.equal(
    (await command(1, null, "pay", pay(1500, { due }))).message,
    "Scheduled",
  );
  const id = await val("select max(id) from orders where state='Scheduled'");
  await assert.rejects(
    command(2, null, "cancel", { id }),
    /cannot be cancelled/,
  );
  await command(1, null, "cancel", { id });
  assert.equal(
    await val("select count(*) from transactions where order_id=$1", [id]),
    "0",
  );
});
test("organisation and employee privilege administration", async () => {
  const change = { id: 67, role: "Auditor", company: 1 };
  await assert.rejects(command(63, 1, "assign", change), /owner required/);
  await assert.rejects(command(61, 2, "assign", change), /owner required/);
  await command(61, 1, "assign", change);
  assert.equal((await dash(67, 1)).me.role, "Auditor");
  assert.equal((await dash(67, 2)).me.role, "Read-only");
  await assert.rejects(
    command(manager, null, "staff_role", {
      id: employee,
      role: "Manager",
      branch: 2,
    }),
    /Administrator/,
  );
  await command(admin, null, "staff_role", {
    id: employee,
    role: "Employee",
    branch: 2,
  });
  assert.equal((await dash(employee)).me.branch, 2);
});
test("counter approval, scheduled execution and card controls", async () => {
  const clerk = await val("select id from users where login='employee6'");
  const money = {
    account: source,
    amount: "20000000",
    kind: "Cash deposit",
    note: "Counter voucher",
  };
  const b = await val("select balance($1)", [source]);
  await command(clerk, null, "cash", money);
  assert.equal(await val("select balance($1)", [source]), b);
  const id = await val("select max(id) from orders where rail='Cash deposit'");
  await command(manager, null, "check", { id, decision: "Approve" });
  assert.equal(
    BigInt(await val("select balance($1)", [source])),
    BigInt(b) + 20000000n,
  );
  const due = await val("select (current_date+1)::text");
  await command(1, null, "pay", pay(2000, { due }));
  const order = await val("select max(id) from orders where state='Scheduled'");
  await q("update orders set due=current_date where id=$1", [order]);
  await q("select run_jobs()");
  assert.equal(
    await val("select state from orders where id=$1", [order]),
    "Posted",
  );
  const card = (await dash(1)).cards[0];
  await command(1, null, "card", {
    id: card.id,
    amount: "194400",
    blocked: true,
  });
  assert.ok((await dash(1)).cards[0].blocked);
  await assert.rejects(
    command(2, null, "card", { id: card.id, amount: "194400", blocked: false }),
    /unavailable/,
  );
});
test("three distinct checkers and atomic batch validation", async () => {
  await command(61, 1, "policy", { id: 3 });
  const line = pay(5000, { source: biz, beneficiary: ben }).items[0];
  const count = await val("select count(*) from orders");
  await assert.rejects(
    command(63, 1, "pay", { items: [line, { ...line, beneficiary: 0 }] }),
    /Beneficiary/,
  );
  assert.equal(await val("select count(*) from orders"), count);
  const order = await command(63, 1, "pay", { items: [line] });
  const id = Number(order.message.split("#")[1]);
  for (const checker of [61, 62, 65])
    await command(checker, 1, "check", { id, decision: "Approve" });
  assert.equal(
    await val("select count(*) from transactions where order_id=$1", [id]),
    "1",
  );
});
