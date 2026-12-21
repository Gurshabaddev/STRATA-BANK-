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

test("credit purchase, partial payment, one overdue charge and payment in full", async () => {
  const card = await val(
    "insert into cards(account,kind,last4) values($1,'Credit card','9910') returning id",
    [source],
  );
  const buy = { id: card, amount: "120000", note: "Synthetic supplier" };
  await command(1, null, "purchase", buy);
  await assert.rejects(command(2, null, "purchase", buy), /unavailable/);
  await assert.rejects(
    command(1, null, "purchase", { ...buy, amount: "5100000" }),
    /limit/,
  );
  await q("update cards set blocked=true where id=$1", [card]);
  await assert.rejects(command(1, null, "purchase", buy), /blocked/);
  await command(1, null, "cardpay", { id: card, amount: "20000" });
  assert.equal(await val("select card_balance($1)", [card]), "100000");
  await q(
    "insert into bills(card,cutoff,due,amount) values($1,current_date-40,current_date-20,100000)",
    [card],
  );
  await q("select run_jobs()");
  await q("select run_jobs()");
  assert.equal(await val("select card_balance($1)", [card]), "101500");
  assert.equal(
    await val(
      "select count(*) from card_events where card=$1 and event='Finance charge'",
      [card],
    ),
    "1",
  );
  await command(1, null, "cardpay", { id: card, amount: "101500" });
  assert.equal(await val("select card_balance($1)", [card]), "0");
  await assert.rejects(
    command(1, null, "cardpay", { id: card, amount: "100" }),
    /exceeds/,
  );
  const debit = (await dash(1)).cards.find((c) => c.kind === "Debit card");
  const prior = BigInt(await val("select balance($1)", [source]));
  await command(1, null, "purchase", { ...buy, id: debit.id });
  assert.equal(
    BigInt(await val("select balance($1)", [source])),
    prior - 120000n,
  );
});
test("automatic loan collection, mandate, manual catch-up and failed collection", async () => {
  const loan = (await dash(1)).loans[0];
  await q("update instalments set due=current_date-2 where loan=$1 and n=1", [
    loan.id,
  ]);
  await command(1, null, "mandate", { id: loan.id, enabled: false });
  await q("select run_jobs()");
  assert.equal((await dash(1)).loans[0].overdue, 2);
  await command(1, null, "mandate", { id: loan.id, enabled: true });
  await q("update accounts set status='Frozen' where id=$1", [source]);
  await q("select run_jobs()");
  assert.match((await dash(1)).loans[0].schedule[0].reason, /unavailable/);
  await q("update accounts set status='Active' where id=$1", [source]);
  await command(1, null, "repay", { id: loan.id, instalment: 1 });
  await assert.rejects(
    command(1, null, "repay", { id: loan.id, instalment: 1 }),
    /Refresh/,
  );
  await q("update instalments set due=current_date where loan=$1 and n=2", [
    loan.id,
  ]);
  await q("select run_jobs()");
  await q("select run_jobs()");
  assert.equal(
    await val(
      "select count(*) from instalments where loan=$1 and payment is not null",
      [loan.id],
    ),
    "2",
  );
  await assert.rejects(
    command(2, null, "repay", { id: loan.id, instalment: 1 }),
    /Loan unavailable/,
  );
});
test("affordability decision and disbursal require independent employee and manager", async () => {
  const request = {
    account: source,
    kind: "Personal loan",
    amount: "1000000",
    months: 12,
    obligations: "1000",
  };
  for (const [income, eligible] of [
    ["10000", false],
    ["9000000", true],
  ]) {
    const receipt = await command(1, null, "request", { ...request, income });
    const id = Number(receipt.message.split("#")[1]);
    assert.equal(
      await val("select decision from assessments where request=$1", [id]),
      eligible ? "Eligible" : "Decline",
    );
    await command(employee, null, "review", { id, decision: "Verify" });
    const review = () =>
      command(manager, null, "review", { id, decision: "Approve" });
    if (eligible) await review();
    else await assert.rejects(review(), /Affordability/);
  }
});
test("nomination and restrictions, clearing and velocity risk", async () => {
  await command(1, null, "nominee", {
    id: source,
    kind: "Sibling",
    note: "Test nominee",
  });
  assert.equal((await dash(1)).nominees[0].name, "Test nominee");
  await assert.rejects(
    command(3, null, "nominee", { id: source, kind: "Parent", note: "Test" }),
    /nomination/,
  );
  await command(admin, null, "restrict", { id: 1, kind: "pay", deny: true });
  await assert.rejects(command(1, null, "pay", pay(100)), /Permission denied/);
  await command(admin, null, "restrict", { id: 1, kind: "pay", deny: false });
  for (let n = 0; n < 6; n++) await command(1, null, "pay", pay(100));
  assert.ok((await dash(manager)).alerts.some((x) => x.score >= 65));
  assert.equal(
    await val(
      "select count(*) from (select tx from gl_lines group by tx having sum(paise)<>0) x",
    ),
    "0",
  );
  assert.equal(
    await val("select sum(debit::numeric-credit::numeric) from trial_balance"),
    "0",
  );
});
test("enterprise trade, independent FX acceptance, balance reconciliation and organisation scope", async () => {
  await command(63, 1, "trade", {
    kind: "Letter of credit",
    amount: "210000",
    note: "Invoice 202",
    expires: await val("select (current_date+30)::text"),
  });
  const trade = (await dash(63, 1)).trade[0];
  assert.ok(trade);
  await assert.rejects(
    command(manager + 1, null, "trade_review", {
      id: trade.id,
      decision: "Approved",
    }),
    /unavailable/,
  );
  await command(manager, null, "trade_review", {
    id: trade.id,
    decision: "Approved",
  });
  await command(61, 1, "quote", { kind: "USD", amount: "1234" });
  const quote = (await dash(63, 1)).quotes[0];
  assert.equal(quote.paise, "103656");
  await assert.rejects(
    command(61, 1, "book", { id: quote.id }),
    /self-approved/,
  );
  await assert.rejects(command(62, 2, "book", { id: quote.id }), /unavailable/);
  await command(62, 1, "book", { id: quote.id });
  const first = (await dash(63, 1)).entries[0];
  await command(63, 1, "import", {
    lines: [
      { ref: first.ref, amount: first.amount },
      { ref: "unmatched", amount: "123" },
    ],
  });
  const checked = (await dash(63, 1)).imports;
  assert.equal(checked.find((x) => x.ref === first.ref).actual, first.amount);
  assert.equal(checked.find((x) => x.ref === "unmatched").actual, null);
  assert.equal((await dash(63, 2)).imports.length, 0);
});
test("scoped paging, searchable audit, membership lifecycle and API key revocation", async () => {
  const page = (u, o, section, q, account, offset) =>
    val("select read_page($1,$2,$3,$4,$5,$6,5)", [
      u,
      o,
      section,
      q,
      account,
      offset,
    ]);
  assert.equal((await page(2, null, "entries", "", source, 0)).length, 0);
  assert.equal((await page(1, null, "entries", "", source, 0)).length, 5);
  assert.notEqual(
    (await page(1, null, "entries", "", source, 0))[0].ref,
    (await page(1, null, "entries", "", source, 5))[0].ref,
  );
  assert.ok(
    (await page(admin, null, "audit", "Posted", 0, 0)).every((x) =>
      x.action.includes("Posted"),
    ),
  );
  await assert.rejects(page(63, 3, "entries", "", 0, 0), /denied/);
  const hash = randomUUID();
  await q("select issue_key(61,1,'Treasury QA',$1)", [hash]);
  assert.equal((await val("select read_feed($1)", [hash])).organisation, 1);
  const id = (await dash(61, 1)).keys[0].id;
  await assert.rejects(command(61, 2, "key_revoke", { id }), /unavailable/);
  await command(61, 1, "key_revoke", { id });
  await assert.rejects(q("select read_feed($1)", [hash]), /unavailable/);
  await command(admin, null, "join", { id: 67, company: 3, kind: "Auditor" });
  assert.equal((await dash(67, 3)).me.role, "Auditor");
  await command(admin, null, "leave", { id: 67, company: 3 });
  await assert.rejects(dash(67, 3), /access denied/);
});
test("approved public deposit waits for funding, then posts once", async () => {
  const id = await val("select intake($1)", [
    {
      name: "Test Applicant",
      email: "test@example.invalid",
      branch: 1,
      product: "Recurring",
      months: 12,
      amount: "75000",
    },
  ]);
  await command(employee, null, "review", { id, decision: "Verify" });
  await command(manager, null, "review", { id, decision: "Approve" });
  const u = await val("select customer from requests where id=$1", [id]);
  await q("update users set active=true where id=$1", [u]);
  const account = (await dash(u)).accounts[0].id;
  await assert.rejects(
    command(u, null, "fund", { id, account }),
    /Insufficient/,
  );
  await command(employee, null, "cash", {
    account,
    amount: "100000",
    kind: "Cash deposit",
    note: "Test deposit",
  });
  await command(u, null, "fund", { id, account });
  await assert.rejects(
    command(u, null, "fund", { id, account }),
    /already funded/,
  );
  assert.equal((await dash(u)).deposits.length, 1);
  assert.equal(await val("select balance($1)", [account]), "25000");
});
test("notification worker creates only opted-in simulated copies, once", async () => {
  await command(1, null, "alerts", { email: true, sms: true });
  const id = await val(
    "insert into notifications(recipient,message) values(1,'Trial statement ready') returning id",
  );
  await q("update notifications set delivered=true where id=$1", [id]);
  await q("update notifications set delivered=true where id=$1", [id]);
  assert.equal((await dash(1)).deliveries.length, 2);
  assert.equal((await dash(2)).deliveries.length, 0);
});

test("a promoted verifier cannot make the final decision", async () => {
  const id = await val("select intake($1)", [
    {
      name: "Role Change Trial",
      email: "trial-role@example.invalid",
      branch: 1,
      product: "Savings",
    },
  ]);
  await command(employee, null, "review", { id, decision: "Verify" });
  await command(admin, null, "staff_role", {
    id: employee,
    branch: 1,
    role: "Manager",
  });
  try {
    await assert.rejects(
      command(employee, null, "review", { id, decision: "Approve" }),
      /different reviewer/,
    );
    assert.equal(
      await val("select state from requests where id=$1", [id]),
      "Verified",
    );
    await command(manager, null, "review", { id, decision: "Approve" });
  } finally {
    await command(admin, null, "staff_role", {
      id: employee,
      branch: 1,
      role: "Employee",
    });
  }
});
test("new arrears stop a previously eligible loan before disbursement", async () => {
  const req = await command(1, null, "request", {
    account: source,
    kind: "Personal loan",
    amount: "120000",
    months: 12,
    income: "9000000",
    obligations: "0",
  });
  const id = Number(req.message.split("#")[1]);
  await command(employee, null, "review", { id, decision: "Verify" });
  assert.equal(
    await val("select decision from assessments where request=$1", [id]),
    "Eligible",
  );
  const loan = await val(
    "insert into loans(funding,amount,bps,months,autopay) values($1,100,0,1,false) returning id",
    [source],
  );
  await q(
    "insert into instalments(loan,n,due,principal,interest) values($1,1,current_date-1,100,0)",
    [loan],
  );
  const before = await val("select balance($1)", [source]);
  await assert.rejects(
    command(manager, null, "review", { id, decision: "Approve" }),
    /overdue/,
  );
  assert.equal(await val("select balance($1)", [source]), before);
});
test("a backlog of failed collections cannot starve a later due loan", async () => {
  const fresh = await val(
    `with added as (insert into loans(funding,amount,bps,months) select $1,100,0,1 from generate_series(1,101) returning id),
 schedule as (insert into instalments(loan,n,due,principal,interest,last_attempt) select id,1,current_date,100,0,case when id<>max(id) over() then current_date end from added returning loan)
 select max(loan) from schedule`,
    [source],
  );
  await q("select run_jobs()");
  assert.equal(
    await val("select payment is not null from instalments where loan=$1", [
      fresh,
    ]),
    true,
  );
  assert.equal(
    await val(
      "select count(*) from instalments where loan between $1::int-100 and $1::int and payment is not null",
      [fresh],
    ),
    "1",
  );
});
test("month end billing excludes current purchases and cannot duplicate a cutoff", async () => {
  const card = await val(
    "insert into cards(account,kind,last4) values($1,'Credit card','7729') returning id",
    [source],
  );
  await command(1, null, "purchase", {
    id: card,
    amount: "900",
    note: "Current trial",
  });
  const ref = await val(
    `select post(1,(select id from accounts where kind='Treasury'),(select id from accounts where number='MERCHANT-GL-'||$1::text),
  12345,'Credit purchase','Prior trial',null,null,date_trunc('month',current_date)-interval '1 day')`,
    [source],
  );
  await q(
    "insert into card_events(card,tx,event,amount,booked) select $1,id,'Purchase',12345,at::date from transactions where ref=$2",
    [card, ref],
  );
  await q("select cycle_cards()");
  await q("select cycle_cards()");
  assert.deepEqual(
    await q(
      "select amount,due=date_trunc('month',current_date)::date+19 as correct from bills where card=$1",
      [card],
    ),
    [{ amount: "12345", correct: true }],
  );
  assert.equal(
    await val("select count(*) from reconciliation where legs<>2 or net<>0"),
    "0",
  );
});
