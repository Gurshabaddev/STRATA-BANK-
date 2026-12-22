import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const origin = 'https://127.0.0.1:8443';
const read = file => execFileSync("java", ["-jar", "target/core-1.0.0-SNAPSHOT.jar",
  "read-simulation", file], {encoding:"utf8"}).trim();
const browser = await chromium.launch({channel: 'chrome', headless: true});
try {
  for (const [username, width] of [['alice', 390], ['auditor', 1366]]) {
    const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width, height: 820}});
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const failures = [];
    page.on('pageerror', () => failures.push('script error'));
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (path.startsWith('/api/')) console.log('HTTPS',width,response.request().method(),path,response.status());
    });
    await page.goto(origin);
    await page.getByText(/Educational simulation/).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const password = read(username + '.password');
    await page.getByLabel('Username', {exact: true}).fill(username);
    await page.getByLabel('Password', {exact: true}).fill(password);
    const submitted = page.waitForResponse(res => res.url()===origin+'/api/login');
    await page.getByRole('button', {name: 'Continue'}).click();
    assert.equal((await submitted).status(),200,'Expected a sign-in challenge');
    await page.getByText('Verify sign-in').waitFor();
    const file = await page.locator('#reference').textContent();
    assert(/^[\w-]{43}\.msg$/.test(file));
    const note = read(file);
    const code = note.match(/Code (\d{6})/)[1];
    assert(!((await page.locator('body').innerText()).includes('Code '+code)));
    await page.getByLabel('One-time code').fill(code);
    await page.getByRole('button', {name: 'Verify code'}).click();
    await page.getByRole('heading', {name: 'Signed in'}).waitFor();
    const session = (await context.cookies()).find(c => c.name==='__Host-Strata');
    assert(session && session.secure && session.httpOnly && session.sameSite==='Strict');
    assert(!(await page.evaluate(() => document.cookie.includes('__Host-Strata'))));
    await page.getByText('Recent sign-ins').click();
    await page.locator('#deviceList div').first().waitFor();
    await page.getByRole('button',{name:'Renew session'}).click();
    await page.getByText('Session renewed.').waitFor();
    assert(session.value !== (await context.cookies()).find(c=>c.name==='__Host-Strata').value);
    await page.reload();
    await page.getByRole('heading', {name: 'Signed in'}).waitFor();
    if (username === 'auditor') {
      await page.getByText('Audit log').click();
      await page.locator('#eventList div').first().waitFor();
    } else {
      assert(await page.locator('#events').isHidden());
      assert.equal((await context.request.get(origin+'/api/audit')).status(), 403);
    }
    const signingOut = page.waitForResponse(res => res.url()===origin+'/api/logout');
    await page.getByRole('button', {name:'Sign out',exact:true}).click();
    const response = await signingOut;
    assert.equal(response.status(),200,'Expected the logout endpoint to accept the session and CSRF token');
    await page.getByText('Welcome back').waitFor();
    assert.equal((await context.request.get(origin+'/api/me')).status(), 401);
    assert.equal(failures.length,0);
    await context.close();
    console.log('Passed HTTPS sign-in, audit access, refresh and logout at '+width+'px');
  }
} finally {
  await browser.close();
}
