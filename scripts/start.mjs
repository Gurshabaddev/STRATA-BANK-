import { existsSync } from "node:fs";
import { connect } from "node:net";
import { execFileSync } from "node:child_process";
import "./setup.mjs";
const ready = (port) =>
  new Promise((resolve) => {
    const s = connect(port, "127.0.0.1");
    s.setTimeout(1200);
    s.on("connect", () => {
      s.end();
      resolve(true);
    });
    s.on("error", () => resolve(false));
    s.on("timeout", () => {
      s.destroy();
      resolve(false);
    });
  });
const node = (...args) =>
  execFileSync(process.execPath, args, { stdio: "inherit" });
if (!existsSync(".local/api.exe"))
  throw Error("Build local services first. See README.");
if (!(await ready(55432)) || !(await ready(56379))) node("scripts/local.mjs");
node("scripts/migrate.mjs");
const api = await ready(8080),
  web = await ready(5173);
if (api && !web) node("scripts/dev.mjs");
if (!api && web) node("scripts/dev.mjs", "--native", "--api-only");
if (!api && !web) node("scripts/dev.mjs", "--native");
if (api && web)
  console.log("Strata servers already listening. Visit http://127.0.0.1:5173");
