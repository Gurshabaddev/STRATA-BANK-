import { sample } from "../scripts/demo.mjs";
import { inbox } from "../scripts/code.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile();
import { hosts, browserOptions, verifyTLS } from "./https.mjs";
const ca = process.env.STRATA_TEST_CA;
const browser = await chromium.launch(
  browserOptions(ca ? await verifyTLS(ca) : undefined),
);
const errors = [];
const make = async (port, w = 1430, h = 940) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("response", (r) => {
    if (r.status() >= 400 && !(r.status() === 401 && r.url().includes("/api/")))
      console.log(r.status(), r.url().split("?")[0]);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(
    ca ? "https://" + hosts[port - 5173] : "http://127.0.0.1:" + port,
    {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    },
  );
  await page.evaluate(() => document.fonts.ready);
  return page;
};
try {
  for (const width of [1430, 390]) {
    const page = await make(5173, width);
    await page.getByText("Open an account").waitFor({ timeout: 20000 });
    await page.screenshot({ path: ".local/home" + width + ".png" });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByText("Open an account").click();
    await page
      .locator("select[name=branch] option")
      .first()
      .waitFor({ state: "attached" });
    assert.ok((await page.locator("select[name=branch] option").count()) >= 5);
    await page.close();
  }
  if (!process.argv.includes("--public")) {
    for (const [port, login] of [
      [5174, "customer1"],
      [5175, "accountant"],
      [5176, "employee1"],
      [5176, "manager1"],
      [5176, "admin1"],
    ]) {
      const page = await make(port);
      console.log("Checking", login);
      await page.locator("[name=login]").fill(login);
      await page.locator("[name=password]").fill(sample(login).password);
      await page.getByText("Continue", { exact: true }).click();
      await page
        .locator("[name=code]")
        .fill(inbox(await page.locator("[data-reference]").innerText()));
      await page.getByText("Verify & sign in").click();
      await page.locator(".page-title").waitFor({ timeout: 20000 });
      await page.screenshot({ path: ".local/" + login + ".png" });
      for (const link of await page.locator("nav a").all()) {
        await link.click();
        await page.waitForTimeout(120);
        assert.ok(await page.locator("main").count());
      }
      await page.getByLabel("Sign out").click();
      await page.locator("[name=login]").waitFor();
      console.log("Checked", login);
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  console.log(errors);
  await browser.close();
}
