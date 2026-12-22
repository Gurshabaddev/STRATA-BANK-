import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const origin = 'https://127.0.0.1:8443';
const inbox = process.env.STRATA_INBOX;
const browser = await chromium.launch({channel: 'chrome', headless: true});
try {
  for (const [username, width] of [['alice', 390], ['auditor', 1366]]) {
    const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width, height: 820}});
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const failures = [];
    page.on('pageerror', () => failures.push('script error'));
    await page.goto(origin);
    await page.getByText(/Educational simulation/).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const password = await readFile(join(inbox, username + '.password'), 'utf8');
    await page.getByLabel('Username', {exact: true}).fill(username);
    await page.getByLabel('Password', {exact: true}).fill(password);
    await page.getByRole('button', {name: 'Continue'}).click();
    await page.getByText('Verify sign-in').waitFor();
    const file = await page.locator('#reference').textContent();
    assert(/^[\w-]{43}\.txt$/.test(file));
    const note = await readFile(join(inbox, file), 'utf8');
    const code = note.match(/Code (\d{6})/)[1];
    assert(!((await page.locator('body').innerText()).includes('Code '+code)));
    await page.getByLabel('One-time code').fill(code);
    await page.getByRole('button', {name: 'Verify code'}).click();
    await page.getByRole('heading', {name: 'Signed in'}).waitFor();
    const session = (await context.cookies()).find(c => c.name==='__Host-Strata');
    assert(session && session.secure && session.httpOnly && session.sameSite==='Strict');
    assert(!(await page.evaluate(() => document.cookie.includes('__Host-Strata'))));
    await page.reload();
    await page.getByRole('heading', {name: 'Signed in'}).waitFor();
    if (username === 'auditor') {
      await page.getByText('Audit log').click();
      await page.locator('#eventList div').first().waitFor();
    } else {
      assert(await page.locator('#events').isHidden());
      assert.equal((await context.request.get(origin+'/api/audit')).status(), 403);
    }
    await page.getByRole('button', {name:'Sign out'}).click();
    await page.getByText('Welcome back').waitFor();
    assert.equal((await context.request.get(origin+'/api/me')).status(), 401);
    assert.equal(failures.length,0);
    await context.close();
    console.log('Passed HTTPS sign-in, audit access, refresh and logout at '+width+'px');
  }
} finally {
  await browser.close();
}
