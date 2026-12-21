import { sample } from "../scripts/demo.mjs";
import { inbox } from "../scripts/code.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile();
const { ADMIN_URL } = process.env;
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
  call.pin = sample(name).pin;
  const a = await call("login", credentials(name, portal));
  assert.equal(a.status, 200);
  const b = await call("verify", {
    challenge: a.data.challenge,
    code: inbox(a.data.delivery),
  });
  assert.equal(b.status, 200);
  return b;
};

import { createHmac, randomBytes, randomInt } from "node:crypto";
assert.ok(
  new URL(url).hostname === "127.0.0.1" ||
    (process.env.STRATA_TEST_CONTAINER === "1" &&
      url === "http://api:8080/api/"),
  "Use an isolated Strata test API",
);
const pin = sample("manager1").pin;
const req = async (call, op, data) => {
  const r = await call("command", {
    key: randomUUID(),
    pin: call.pin,
    op,
    data,
  });
  assert.equal(r.status, 200, r.data.error);
  return r.data;
};
const clerk = client(),
  boss = client(),
  customer = client();
let id = Number(process.env.RESUME_TRIAL || 0);
await signin(clerk, "employee1", "staff");
await signin(boss, "manager1", "staff");
if (!id) {
  const a = await client()("apply", {
    branch: 1,
    name: "Synthetic Trial",
    email: "trial@example.invalid",
    product: "Savings",
  });
  assert.equal(a.status, 200);
  id = Number(a.data.message.match(/#(\d+)/)[1]);
  await req(clerk, "review", { id, decision: "Verify" });
  await req(boss, "review", { id, decision: "Approve" });
}
const login = "app." + id,
  user = (await boss("dashboard")).data.directory.find(
    (x) => x.login === login,
  );
assert.ok(user && !user.active);
const password = randomBytes(24).toString("hex"),
  newPin = String(randomInt(100000, 1000000));
const activation = await boss("activate", {
  id: user.id,
  pin,
  password,
  newPin,
});
assert.equal(activation.status, 200, activation.data.error);
const auth = () => customer("login", { login, password, portal: "personal" });
const first = (await auth()).data;
assert.equal(
  (
    await customer("verify", {
      challenge: first.challenge,
      code: inbox(first.delivery),
    })
  ).status,
  200,
);
assert.equal((await customer("dashboard")).data.accounts[0].balance, "0");
console.log(
  "Public onboarding, KYC, approval, activation and first login passed",
);
const setup = await customer("totp", { pin: newPin });
assert.equal(setup.status, 200);
const bits = [...setup.data.secret]
  .map((c) =>
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"),
  )
  .join("");
const secret = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
function totp() {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac("sha1", secret).update(counter).digest();
  return String(
    (digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1000000,
  ).padStart(6, "0");
}
if (Date.now() % 30000 > 27000)
  await new Promise((done) => setTimeout(done, 3500));
const enabled = await customer("totp", { pin: newPin, code: totp() });
assert.equal(enabled.status, 200);
assert.equal(enabled.data.codes.length, 4);
await customer("logout");
const second = (await auth()).data;
assert.ok(second.totp && !second.demoCode);
await new Promise((done) => setTimeout(done, 31500 - (Date.now() % 30000)));
const v = await customer("verify", {
  challenge: second.challenge,
  code: totp(),
});
assert.equal(v.status, 200, v.data.error);
console.log("Authenticator enrolment and independent TOTP verified");
await customer("logout");
const recover = (await auth()).data;
assert.equal(
  (
    await customer("verify", {
      challenge: recover.challenge,
      code: enabled.data.codes[0],
    })
  ).status,
  200,
);
assert.equal((await customer("dashboard")).data.me.totp, false);
console.log("Recovery code consumed and authenticator reset");
assert.equal(
  (
    await boss("command", {
      key: randomUUID(),
      pin,
      op: "user",
      data: { id: user.id, active: false },
    })
  ).status,
  422,
);
{
  const admin = client();
  await signin(admin, "admin1", "staff");
  await req(admin, "user", { id: user.id, active: false });
  await admin("logout");
}
assert.equal((await customer("dashboard")).status, 401);
console.log("Synthetic trial user disabled and session revoked");
await boss("logout");
await clerk("logout");
