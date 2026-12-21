// Validate Caddy with the stack's own CA. No global certificate or hosts changes.
import { readFileSync } from "node:fs";
import https from "node:https";
import { X509Certificate, createHash } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { sample } from "../scripts/demo.mjs";
import { inbox } from "../scripts/code.mjs";
export const hosts = ["www", "online", "business", "operations"].map(
  (n) => n + ".stratabank.local",
);
export async function verifyTLS(ca) {
  const pins = new Set();
  function check(host, path, body, cookie = "") {
    return new Promise((ok, fail) => {
      const req = https.request(
        {
          host: "127.0.0.1",
          servername: host,
          ca: readFileSync(ca),
          path,
          method: body ? "POST" : "GET",
          timeout: 5000,
          agent: false,
          headers: {
            Host: host,
            Origin: "https://" + host,
            "X-Strata": "1",
            "Content-Type": "application/json",
            Cookie: cookie,
          },
        },
        (r) => {
          const cert = new X509Certificate(r.socket.getPeerCertificate().raw);
          pins.add(
            createHash("sha256")
              .update(cert.publicKey.export({ format: "der", type: "spki" }))
              .digest("base64"),
          );
          let text = "";
          r.setEncoding("utf8");
          r.on("data", (s) => (text += s));
          r.on("end", () =>
            ok({ status: r.statusCode, headers: r.headers, text }),
          );
        },
      );
      req.on("timeout", () => req.destroy(Error("TLS timeout")));
      req.on("error", fail);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
  }
  for (let i = 0; i < 60; i++) {
    try {
      if ((await check(hosts[0], "/api/health")).status === 200) break;
    } catch (e) {
      if (i === 59) throw e;
    }
    await sleep(300);
  }
  const scripts = new Set();
  for (const host of hosts) {
    const root = await check(host, "/");
    assert.equal(root.status, 200);
    assert.ok(root.text.includes('id="root"'));
    assert.equal(root.headers["x-frame-options"], "DENY");
    const js = root.text.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(js, "Missing production bundle");
    scripts.add(js);
    const asset = await check(host, js);
    assert.equal(asset.status, 200);
    assert.match(asset.headers["content-type"], /javascript/);
    assert.equal(JSON.parse((await check(host, "/api/health")).text).ok, true);
    console.log("Verified https://" + host);
  }
  assert.equal(scripts.size, 4, "Expected four independent bundles");
  for (const [n, portal, login, role, org] of [
    [1, "personal", "customer49", "Customer", 0],
    [2, "business", "accountant", "Accountant", 1],
    [3, "staff", "employee1", "Employee", 0],
    [3, "staff", "manager1", "Manager", 0],
    [3, "staff", "admin1", "Administrator", 0],
  ]) {
    const call = (path, body, cookie) =>
      check(hosts[n], "/api/" + path, body, cookie);
    const result = await call("login", {
      login,
      portal,
      password: sample(login).password,
    });
    assert.equal(result.status, 200, login);
    const a = JSON.parse(result.text);
    assert.equal(a.demoCode, undefined);
    const signed = await call("verify", {
      challenge: a.challenge,
      code: inbox(a.delivery),
    });
    assert.equal(signed.status, 200);
    const cookies = signed.headers["set-cookie"];
    assert.equal(cookies.length, 2);
    assert.ok(
      cookies.every(
        (c) =>
          /;\s*secure/i.test(c) &&
          /HttpOnly/i.test(c) &&
          /SameSite=Strict/i.test(c) &&
          !/;\s*domain=/i.test(c),
      ),
    );
    const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
    const dash = await call("dashboard", { org }, cookie);
    assert.equal(dash.status, 200);
    assert.equal(JSON.parse(dash.text).me.role, role);
    assert.equal((await call("logout", {}, cookie)).status, 200);
    assert.equal((await call("dashboard", { org }, cookie)).status, 401);
    console.log(
      "TLS login, secure cookies, dashboard and revocation passed for " + role,
    );
  }
  return [...pins];
}
export function browserOptions(pins) {
  return {
    ...(process.platform === "win32" ? { channel: "chrome" } : {}),
    ...(pins
      ? {
          args: [
            "--host-resolver-rules=" +
              hosts.map((h) => "MAP " + h + " 127.0.0.1").join(", "),
            "--ignore-certificate-errors-spki-list=" + pins.join(","),
          ],
        }
      : {}),
  };
}
