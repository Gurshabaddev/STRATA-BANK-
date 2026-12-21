import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
async function unpack(name, version, dest, pinned) {
  const meta = await fetch(
    "https://registry.npmjs.org/" + name + "/" + version,
  ).then((r) => r.json());
  if (pinned && meta.dist.integrity !== pinned)
    throw Error("Unexpected portable PostgreSQL package");
  const body = Buffer.from(
    await fetch(meta.dist.tarball).then((r) => r.arrayBuffer()),
  );
  if (
    "sha512-" + createHash("sha512").update(body).digest("base64") !==
    meta.dist.integrity
  )
    throw Error("checksum");
  mkdirSync(dest, { recursive: true });
  writeFileSync(dest + ".tgz", body);
  execFileSync("tar", [
    "xf",
    dest + ".tgz",
    "--strip-components=1",
    "-C",
    dest,
  ]);
  console.log(name, meta.version);
}
if (process.argv.includes("--postgres17")) {
  await unpack(
    "@embedded-postgres/windows-x64",
    "17.12.0-beta.19",
    ".local/pg17",
    "sha512-BAbR0nRsyJZs/4wO7b5fyF3HsrhTevEo74zUr5nmFS+zX1s7MbrIOVSos0fGQoLNmpP1Ljj+Jik0B3JDz6xx9w==",
  );
} else {
  await unpack("npm", "11.6.2", ".local/npm");
  await unpack("@embedded-postgres/windows-x64", "19.0.0-beta.20", ".local/pg");
}
