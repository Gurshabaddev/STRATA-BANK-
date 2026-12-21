import { sample } from "../scripts/demo.mjs";
import { inbox } from "../scripts/code.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
process.loadEnvFile();
const { ADMIN_URL } = process.env;
const db = new pg.Client({ connectionString: ADMIN_URL });
const browser = await chromium.launch(
  process.platform === "win32" ? { channel: "chrome" } : {},
);
const pages = [];
const value = async (sql, params = []) =>
  Object.values((await db.query(sql, params)).rows[0])[0];
const click = (page, text) =>
  page.getByText(text, { exact: true }).first().click();
const sign = async (port, login) => {
  const page = await browser.newPage();
  pages.push(page);
  await page.goto("http://127.0.0.1:" + port);
  await page.fill("[name=login]", login);
  page.testPin = sample(login).pin;
  await page.fill("[name=password]", sample(login).password);
  await click(page, "Continue");
  await page.fill(
    "[name=code]",
    inbox(await page.locator("[data-reference]").innerText()),
  );
  await click(page, "Verify & sign in");
  await page.waitForSelector(".page-title");
  return page;
};
const pay = async (page, memo) => {
  await page.selectOption("[name=beneficiary]", { index: 1 });
  await page.fill("[name=amount]", "10.05");
  await page.fill("[name=memo]", memo);
};
const confirm = async (page) => {
  await page.fill("[name=pin]", page.testPin);
  const sent = page.waitForResponse((r) => r.url().endsWith("/command"));
  await click(page, "Confirm");
  const response = await sent;
  const body = await response.json();
  assert.equal(response.status(), 200, body.error);
  await page.waitForSelector("[role=status]");
  return body.message;
};
const undo = async (page, ref) => {
  const result = await page.evaluate(
    async (body) =>
      (
        await fetch("/api/command", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Strata": "1" },
          body: JSON.stringify(body),
        })
      ).json(),
    {
      op: "reverse",
      data: { ref, note: "Automated demo correction" },
      pin: page.testPin,
      key: randomUUID(),
    },
  );
  assert.match(result.message, /^ST/);
};
try {
  await db.connect();
  const admin = await sign(5176, "admin1");
  const user = await sign(5174, "customer55");
  const memo = "QA " + randomUUID().slice(0, 8);
  await click(user, "Transfer");
  await pay(user, memo);
  await click(user, "Review transfer");
  const ref = await confirm(user);
  assert.match(ref, /^ST/);
  assert.equal(
    await value(
      "select sum(abs(paise)) from ledger_entries e join transactions t on t.id=e.tx where ref=$1",
      [ref],
    ),
    "2010",
  );
  await undo(admin, ref);
  console.log("Transfer and linked reversal verified");
  await click(user, "Statements");
  for (const label of ["CSV", "PDF"]) {
    const download = user.waitForEvent("download");
    await user.getByRole("button", { name: label }).click();
    assert.equal(await (await download).failure(), null);
  }
  console.log("Both statement downloads completed");
  const maker = await sign(5175, "accountant");
  await click(maker, "Payments");
  await pay(maker, memo + " payroll");
  await click(maker, "Add to payment run");
  await click(maker, "Submit run");
  const pending = await confirm(maker);
  assert.match(pending, /Pending approval/);
  const id = Number(pending.split("#")[1]);
  assert.equal(
    await value("select count(*) from transactions where order_id=$1", [id]),
    "0",
  );
  const checker = await sign(5175, "finance");
  await click(checker, "Approvals");
  await checker
    .locator("tr")
    .filter({ hasText: memo + " payroll" })
    .getByText("Approve", { exact: true })
    .click();
  const ref2 = await confirm(checker);
  assert.match(ref2, /^ST/);
  assert.equal(
    await value("select count(*) from transactions where order_id=$1", [id]),
    "1",
  );
  await undo(admin, ref2);
  console.log("Maker, independent approval, posting and reversal verified");
  assert.equal(
    await value("select count(*) from reconciliation where net<>0 or legs<>2"),
    "0",
  );
  console.log("Reconciled all journals");
} finally {
  for (const page of pages)
    await page
      .getByLabel("Sign out")
      .click({ timeout: 1500 })
      .catch(() => {});
  await browser.close();
  await db.end();
}
