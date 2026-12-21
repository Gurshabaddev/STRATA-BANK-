// Optional portable development environment for Windows x64. No global installation.
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { zstdDecompressSync } from "node:zlib";
const home = ".local",
  base = "https://repo.msys2.org/mingw/ucrt64/",
  prefix = "mingw-w64-ucrt-x86_64-";
mkdirSync(home + "/cache", { recursive: true });
async function get(url, name, checksum) {
  const path = home + "/cache/" + name;
  if (existsSync(path) && (!checksum || hash(readFileSync(path)) === checksum))
    return path;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const r = await fetch(
        url.replace(
          "repo.msys2.org",
          [
            "repo.msys2.org",
            "mirror.msys2.org",
            "mirror.msys2.org",
            "repo.msys2.org",
            "repo.msys2.org",
            "mirror.msys2.org",
          ][attempt],
        ),
        { signal: AbortSignal.timeout(1500000) },
      );
      if (!r.ok) throw Error(String(r.status) + " " + url);
      const b = Buffer.from(await r.arrayBuffer());
      if (checksum && hash(b) !== checksum) throw Error("checksum " + name);
      writeFileSync(path, b);
      return path;
    } catch (e) {
      console.error(name, e.cause?.code || e.message);
      if (attempt === 5) throw e;
      await new Promise((r) => setTimeout(r, 6000));
    }
  }
}
function hash(b) {
  return createHash("sha256").update(b).digest("hex");
}
function unpack(path, dest, more = []) {
  mkdirSync(dest, { recursive: true });
  let b = readFileSync(path);
  if (b.readUInt32LE() === 0xfd2fb528)
    b = zstdDecompressSync(b, { maxOutputLength: 800000000 });
  execFileSync("tar", ["xf", "-", "-C", dest, ...more], { input: b });
}
async function packages() {
  const db = await get(base + "ucrt64.db", "ucrt64.db");
  unpack(db, home + "/db");
  const map = new Map();
  for (const f of readdirSync(home + "/db")) {
    const file = home + "/db/" + f + "/desc";
    if (!existsSync(file)) continue;
    const s = readFileSync(file, "utf8");
    const read = (k) =>
      s
        .split("%" + k + "%\n")[1]
        ?.split("\n\n")[0]
        .trim();
    map.set(read("NAME"), {
      f: read("FILENAME"),
      sha: read("SHA256SUM"),
      deps: (read("DEPENDS") || "").split("\n"),
    });
  }
  const todo = new Set(
    "gcc drogon libpqxx redis-plus-plus libsodium spdlog openssl jsoncpp fmt cmake ninja docker-compose"
      .split(" ")
      .map((n) => prefix + n),
  );
  for (const n of todo) {
    const p = map.get(n);
    if (p)
      for (const d of p.deps) {
        const dep = d.split(/[=<>]/)[0];
        if (dep && dep.startsWith(prefix) && !dep.endsWith("-docs"))
          todo.add(dep);
      }
    else console.log("missing", n);
  }
  const list = [...todo].map((n) => map.get(n)).filter(Boolean);
  console.log(
    list.map((p) => p.f.slice(prefix.length).split("-any")[0]).join(" "),
  );
  const worker = async () => {
    while (list.length) {
      const p = list.shift();
      try {
        if (
          existsSync(home + "/cache/" + p.f) &&
          !process.argv.includes("--extract")
        )
          continue;
        const path = await get(base + p.f, p.f, p.sha);
        unpack(path, home, ["ucrt64"]);
        console.log("installed", p.f);
      } catch (e) {
        console.error(e.message);
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
}
async function other() {
  const jwt = await get(
    "https://codeload.github.com/Thalhammer/jwt-cpp/tar.gz/refs/tags/v0.7.1",
    "jwt.tar.gz",
    "e52f247d5e62fac5da6191170998271a70ce27f747f2ce8fde9b09f96a5375a4",
  );
  unpack(jwt, home + "/jwt", ["--strip-components=1"]);
  if (existsSync(".local/redis/redis-server.exe")) return;
  const redis = await get(
    "https://github.com/redis-windows/redis-windows/releases/download/7.4.2/Redis-7.4.2-Windows-x64-msys2.zip",
    "redis.zip",
    "65c8d2ff57572afa3cf4634820d4cdb8921e82760b272ad1dd12f38308414a96",
  );
  unpack(redis, home + "/redis", ["--strip-components=1"]);
}
await Promise.all([packages(), other()]);
