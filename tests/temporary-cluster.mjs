// Only removes the directory created by this invocation under the resolved local kit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdtempSync,
  writeFileSync,
  unlinkSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { join, dirname, basename } from "node:path";
export async function withCluster(bin, port, run) {
  const base = realpathSync(".local");
  const root = realpathSync(mkdtempSync(join(base, "recovery-")));
  assert.equal(dirname(root), base);
  const data = join(root, "pg");
  const password = randomBytes(32).toString("hex");
  let started = false,
    safe = false;
  const ctl = (...args) =>
    execFileSync(join(bin, "pg_ctl.exe"), ["-D", data, ...args], {
      windowsHide: true,
      stdio: "inherit",
    });
  try {
    const pw = join(root, "bootstrap");
    writeFileSync(pw, password, { mode: 0o600, flag: "wx" });
    try {
      execFileSync(
        join(bin, "initdb.exe"),
        [
          "-D",
          data,
          "-U",
          "postgres",
          "--auth=scram-sha-256",
          "-E",
          "UTF8",
          "--locale=C",
          "--pwfile=" + pw,
        ],
        { windowsHide: true },
      );
    } finally {
      unlinkSync(pw);
    }
    ctl(
      "start",
      "-l",
      join(root, "server.log"),
      "-o",
      "-p " + port + " -h 127.0.0.1",
      "-w",
    );
    started = true;
    return await run({ port, password });
  } finally {
    if (started) ctl("stop", "-m", "fast", "-w");
    safe =
      realpathSync(root) === root &&
      dirname(root) === base &&
      /^recovery-[A-Za-z0-9]{6}$/.test(basename(root));
    if (safe)
      rmSync(root, {
        recursive: true,
        force: false,
        maxRetries: 5,
        retryDelay: 300,
      });
  }
}
