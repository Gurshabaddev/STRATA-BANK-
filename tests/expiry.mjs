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
const credentials = (login = "customer59", portal = "personal") => ({
  login,
  portal,
  password: sample(login).password,
});
const call = client(),
  { data: a } = await call("login", credentials("customer57"));
assert.ok(a.challenge);
await new Promise((done) => setTimeout(done, 181000));
assert.equal(
  (await call("verify", { challenge: a.challenge, code: inbox(a.delivery) }))
    .status,
  401,
);
console.log("Expired OTP rejected");
