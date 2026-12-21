import { nativeEnvironment } from "./native-env.mjs";
import { verifyTLS, hosts } from "../tests/https.mjs";
// Run the same virtual hosts as Compose, with an isolated local CA.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { once } from "node:events";
import "./caddy.mjs";

const dir = ".local/tls";
mkdirSync(dir, { recursive: true });
const config =
  `{
 admin off
 persist_config off
 default_bind 127.0.0.1
 auto_https disable_redirects
 skip_install_trust
 storage file_system {
  root .local/tls/data
 }
}
` +
  readFileSync("infra/docker/Caddyfile", "utf8")
    .replace("/srv/{args[0]}", "apps/web-{args[0]}/dist")
    .replace("api:8080", "127.0.0.1:18085");
const file = dir + "/Caddyfile";
writeFileSync(file, config);
const env = {
  Path: process.env.Path,
  SystemRoot: process.env.SystemRoot,
  PROXY_KEY: process.env.PROXY_KEY,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  APPDATA: resolve(dir),
  LOCALAPPDATA: resolve(dir),
  XDG_DATA_HOME: resolve(dir),
  XDG_CONFIG_HOME: resolve(dir),
};
const apiEnv = {
  ...nativeEnvironment("api"),
  STRATA_PORT: "18085",
  TLS_COOKIES: "1",
  ORIGINS: hosts.map((h) => "https://" + h).join(","),
};
const exe = resolve(".local/caddy.exe");
execFileSync(exe, ["validate", "--config", file], { env, stdio: "inherit" });
const api = spawn(resolve("build/api.exe"), [], {
  env: apiEnv,
  stdio: "inherit",
  windowsHide: true,
});
const proxy = spawn(exe, ["run", "--config", file], {
  env,
  stdio: "inherit",
  windowsHide: true,
});
let stopping = false;
const stop = () => {
  stopping = true;
  for (const child of [api, proxy]) if (child.exitCode == null) child.kill();
};
process.on("SIGINT", stop);
const ca = dir + "/data/pki/authorities/local/root.crt";
try {
  if (process.argv.includes("--browser")) {
    process.env.STRATA_TEST_CA = resolve(ca);
    await import("../tests/browser.mjs");
  } else await verifyTLS(ca);
  if (process.argv.includes("--serve"))
    await Promise.race([once(api, "exit"), once(proxy, "exit")]);
} finally {
  stop();
}
