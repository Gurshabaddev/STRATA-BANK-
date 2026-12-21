import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { inbox } from "./code.mjs";
if (existsSync(".env")) process.loadEnvFile();
export function sample(login) {
  const key = process.env.DEMO_ROOT;
  if (!key || key.length !== 64) throw Error("Run node scripts/setup.mjs");
  const derive = (label) =>
    createHmac("sha256", key)
      .update(label + "|" + login)
      .digest();
  return {
    password: derive("password").toString("hex").slice(0, 20),
    pin: String(100000 + (derive("pin").readUInt32BE(0) % 900000)),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.stdout.isTTY)
    throw Error("Open Strata-Login.cmd from an interactive console");
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const login = (
      process.argv[2] || (await terminal.question("Demo login ID  "))
    )
      .trim()
      .toLowerCase();
    if (
      !/^(customer([1-9]|[1-5][0-9]|60)|employee([1-9]|1[0-9]|20)|manager[1-5]|admin[12]|(owner|finance|accountant)([3-9]|10)?|maker|approver|auditor|viewer)$/.test(
        login,
      )
    )
      throw Error("Use a seeded demo identity.");
    const { password, pin } = sample(login);
    process.stdout.write(
      "Local seed credentials for " +
        login +
        "\nPassword  " +
        password +
        "\nPIN       " +
        pin +
        "\n",
    );
    const ref = await terminal.question(
      "Sign in on the website, then paste the delivery reference here. Press Enter to skip.\n",
    );
    if (ref.trim())
      process.stdout.write("One-time code  " + inbox(ref.trim()) + "\n");
  } finally {
    terminal.close();
  }
}
