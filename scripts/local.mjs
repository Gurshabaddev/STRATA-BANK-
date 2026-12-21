import "./setup.mjs";
import { existsSync, writeFileSync, unlinkSync, openSync } from "node:fs";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { resolve } from "node:path";
process.loadEnvFile();
const pg = ".local/pg/native/bin/",
  db = resolve(".local/data"),
  env = process.env;
if (!existsSync(db + "/PG_VERSION")) {
  const temp = resolve(".local/init-pass");
  writeFileSync(temp, env.POSTGRES_PASSWORD, { mode: 0o600 });
  try {
    execFileSync(
      pg + "initdb.exe",
      [
        "-D",
        db,
        "-U",
        "postgres",
        "-E",
        "UTF8",
        "--locale=C",
        "--auth=scram-sha-256",
        "--pwfile=" + temp,
      ],
      { stdio: "inherit" },
    );
  } finally {
    unlinkSync(temp);
  }
}
if (
  spawnSync(pg + "pg_ctl.exe", ["status", "-D", db], { windowsHide: true })
    .status === 3
)
  execFileSync(
    pg + "pg_ctl.exe",
    [
      "start",
      "-D",
      db,
      "-l",
      resolve(".local/pg.log"),
      "-o",
      "-p 55432 -h 127.0.0.1",
      "-w",
    ],
    { stdio: "inherit" },
  );
const fd = openSync(".local/redis.log", "a");
const child = spawn(resolve(".local/redis/redis-server.exe"), ["-"], {
  cwd: resolve(".local"),
  stdio: ["pipe", fd, fd],
  detached: true,
  windowsHide: true,
});
child.stdin.end(
  "bind 127.0.0.1\nport 56379\nrequirepass " +
    env.REDIS_PASSWORD +
    '\nsave ""\n',
);
child.unref();
