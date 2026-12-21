// Obtain the portable development proxy only. Never install it as a service.
import { createHash } from "node:crypto";
import { writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
const version = "2.10.2",
  base =
    "https://github.com/caddyserver/caddy/releases/download/v" +
    version +
    "/caddy_" +
    version +
    "_";
if (!existsSync(".local/caddy.exe")) {
  async function read(name) {
    const r = await fetch(base + name, { signal: AbortSignal.timeout(160000) });
    if (!r.ok) throw Error("Release download failed " + r.status);
    return Buffer.from(await r.arrayBuffer());
  }
  const sums = await read("checksums.txt"),
    file = await read("windows_amd64.zip");
  const sha = createHash("sha512").update(file).digest("hex");
  if (
    !sums
      .toString()
      .split("\n")
      .some((l) => l.startsWith(sha) && l.trim().endsWith("_windows_amd64.zip"))
  )
    throw Error("Invalid archive checksum");
  writeFileSync(".local/caddy.zip", file);
  execFileSync("tar", ["xf", ".local/caddy.zip", "-C", ".local", "caddy.exe"]);
  console.log("Caddy archive verified");
}
