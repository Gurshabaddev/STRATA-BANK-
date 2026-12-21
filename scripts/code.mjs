import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
if (existsSync(".env")) process.loadEnvFile();
export function inbox(reference) {
  if (!/^[a-f0-9]{16}$/.test(reference))
    throw Error("Invalid delivery reference");
  const result = createHmac("sha256", process.env.DELIVERY_KEY)
    .update(reference)
    .digest();
  return String((result.readUInt32BE() & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.stdout.isTTY)
    throw Error("Use an interactive terminal for the local authenticator");
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const ref =
      process.argv[2] ||
      (await terminal.question("Strata delivery reference  "));
    process.stdout.write("One-time code  " + inbox(ref.trim()) + "\n");
  } finally {
    terminal.close();
  }
}
