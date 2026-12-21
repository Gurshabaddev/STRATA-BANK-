import { sample } from "../scripts/demo.mjs";
// Serve the production bundles only on loopback, with real isolated API requests.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright";
import { inbox } from "../scripts/code.mjs";
import assert from "node:assert/strict";
export async function testWeb() {
  const browser = await chromium.launch({ channel: "chrome" });
  const servers = [],
    errors = [];
  async function start(name) {
    const folder = resolve("apps/web-" + name + "/dist");
    const server = createServer(async (req, res) => {
      try {
        const { pathname } = new URL(req.url, "http://localhost");
        if (pathname.startsWith("/api/")) {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const result = await fetch("http://127.0.0.1:18084" + pathname, {
            method: "POST",
            headers: {
              origin: "http://localhost:5174",
              "x-strata": "1",
              "content-type": "application/json",
              cookie: req.headers.cookie || "",
            },
            body: Buffer.concat(chunks),
          });
          res.writeHead(result.status, {
            "content-type": "application/json",
            "set-cookie": result.headers.getSetCookie(),
          });
          res.end(await result.text());
        } else {
          const asset = pathname.startsWith("/assets/")
            ? resolve(folder, pathname.slice(1))
            : resolve(folder, "index.html");
          if (!asset.startsWith(folder + sep) || !existsSync(asset)) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.setHeader(
            "content-type",
            {
              ".html": "text/html; charset=utf-8",
              ".js": "application/javascript",
              ".css": "text/css",
              ".woff2": "font/woff2",
            }[extname(asset)] || "application/octet-stream",
          );
          res.end(readFileSync(asset));
        }
      } catch {
        res.writeHead(500);
        res.end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    servers.push(server);
    return "http://127.0.0.1:" + server.address().port;
  }
  const page = async (domain, login) => {
    const p = await browser.newPage({ viewport: { width: 390, height: 860 } });
    p.setDefaultTimeout(30000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(domain);
    if (login) {
      await p.fill("[name=login]", login);
      p.testPin = sample(login).pin;
      await p.fill("[name=password]", sample(login).password);
      await p.getByText("Continue", { exact: true }).click();
      await p.fill(
        "[name=code]",
        inbox(await p.locator("[data-reference]").innerText()),
      );
      const verified = p.waitForResponse((r) =>
        r.url().endsWith("/api/verify"),
      );
      await p.getByText("Verify & sign in").click();
      assert.equal((await verified).status(), 200, "MFA failed for " + login);
      await p.locator(".page-title").waitFor();
    }
    return p;
  };
  async function nav(p, name) {
    await p.getByRole("button", { name: "Menu", exact: true }).click();
    await p.locator("nav").getByText(name, { exact: true }).click();
    await p.waitForTimeout(100);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "Overflow " + name,
    );
  }
  async function accept(p) {
    const dialog = p.getByRole("dialog");
    await dialog.locator("input[name=pin]").fill(p.testPin);
    const sent = p.waitForResponse((r) => r.url().endsWith("/command"));
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    const r = await sent;
    const body = await r.json();
    assert.equal(r.status(), 200, body.error);
    assert.ok(!body.message.startsWith("Failed"));
    await dialog.waitFor({ state: "hidden" });
    await p.waitForTimeout(170);
  }
  try {
    const [site, personal, business, staff] = await Promise.all(
      ["public", "personal", "business", "staff"].map(start),
    );
    const applicant = await page(site + "/apply/personal-loan");
    await applicant.fill("[name=name]", "Demo Applicant");
    await applicant.fill("[name=email]", "browser@example.invalid");
    for (const [key, v] of Object.entries({
      amount: "10000.05",
      income: "65000",
      obligations: "500",
      months: "12",
    }))
      await applicant.fill("[name=" + key + "]", v);
    await applicant.setInputFiles("[type=file]", {
      name: "synthetic.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Generated sample identity"),
    });
    await applicant.check("[type=checkbox]");
    await applicant.getByText("Submit request").click();
    await applicant.getByText(/Application #\d+ received/).waitFor();
    const person = await page(personal, "customer1");
    await nav(person, "Loans");
    await person.locator("summary").first().click();
    await person.getByText("Pay instalment").first().click();
    await accept(person);
    await person.getByText("Paid", { exact: true }).first().waitFor();
    await nav(person, "Cards");
    await person.getByText("Simulate a purchase").first().click();
    await person.fill("[name=note]", "Tea House");
    await person.locator("details [name=amount]").first().fill("5.00");
    await person.getByText("Review purchase").click();
    await accept(person);
    await person.getByText("Tea House").first().waitFor();
    await nav(person, "Accounts");
    await person.fill("[name=note]", "Trial Nominee");
    await person.fill("[name=kind]", "Sibling");
    await person.getByText("Review nomination").click();
    await accept(person);
    await person.getByText("Trial Nominee").waitFor();
    const company = await page(business, "accountant");
    await nav(company, "Trade and forex");
    await company.locator("[name=amount]").first().fill("25");
    await company.getByText("Request quote").click();
    await accept(company);
    await company.getByText("Pending", { exact: true }).first().waitFor();
    await nav(company, "Cash management");
    await company.locator("input[type=file]").setInputFiles({
      name: "lines.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("test-unknown,-12.34"),
    });
    await company.waitForFunction(
      () => document.querySelector("textarea").value.length > 1,
    );
    await company.getByText("Compare with ledger").click();
    await accept(company);
    await company.getByText("Missing", { exact: true }).first().waitFor();
    const emp = await page(staff, "employee1");
    const row = emp.locator("tr").filter({ hasText: "Demo Applicant" }).first();
    const download = emp.waitForEvent("download");
    await row.getByText("Download evidence").click();
    assert.equal(await (await download).failure(), null);
    await row.getByText("Verify", { exact: true }).click();
    await accept(emp);
    const manager = await page(staff, "manager1");
    await nav(manager, "Approvals");
    await manager
      .locator("tr")
      .filter({ hasText: "Demo Applicant" })
      .getByText("Approve", { exact: true })
      .click();
    await accept(manager);
    const admin = await page(staff, "admin1");
    for (const n of [
      "Access management",
      "General ledger",
      "System health",
      "Activity",
    ])
      await nav(admin, n);
    await admin.fill('[placeholder^="Search by action"]', "credential");
    await admin
      .getByText("Credentials rotated", { exact: true })
      .first()
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Mobile production UI passed for all six experiences, including evidence, loan review and repayment, purchases, nominees, quotes, reconciliation, audit search",
    );
  } finally {
    await browser.close();
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  }
}
