// Use the same deployment checks from Windows and the hosted Linux runner.
import "./setup.mjs";
import { spawnSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  openSync,
  closeSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const windows = process.platform === "win32";
const installed = join(
  process.env.LOCALAPPDATA || ".",
  "Programs",
  "DockerDesktop",
  "resources",
  "bin",
  "docker.exe",
);
const docker = windows && existsSync(installed) ? installed : "docker";
function run(bin, args, options = {}) {
  const r = spawnSync(bin, args, {
    stdio: "inherit",
    windowsHide: true,
    timeout: 90 * 60 * 1000,
    ...options,
  });
  if (r.error || r.status !== 0) {
    const msg = r.error?.code || "exit " + r.status;
    throw Error(
      (bin === docker ? "Docker" : "Node") +
        " " +
        args.slice(0, 2).join(" ") +
        " failed (" +
        msg +
        ")",
    );
  }
  return r.stdout;
}
const compose = (...args) => run(docker, ["compose", ...args]);
const capture = (...args) =>
  run(docker, ["compose", ...args], {
    timeout: 60000,
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
  });
const postgres = (cmd, ...args) => [
  "exec",
  "-T",
  "postgres",
  cmd,
  "-U",
  "postgres",
  ...args,
];
function preflight() {
  compose("config", "--quiet");
  const spec = JSON.parse(capture("config", "--format", "json")).services;
  assert.deepEqual(Object.keys(spec).sort(), [
    "api",
    "migrate",
    "postgres",
    "redis",
    "web",
    "worker",
  ]);
  for (const name of ["api", "worker", "redis", "postgres", "migrate"])
    assert.equal(spec[name].ports?.length || 0, 0);
  assert.ok(
    spec.web.ports.length === 2 &&
      spec.web.ports.every((p) => p.host_ip === "127.0.0.1"),
  );
  assert.equal(spec.api.environment.TLS_COOKIES, "1");
  assert.equal(spec.api.image, spec.worker.image);
  assert.ok(spec.worker.healthcheck.test.includes("--health"));
  assert.ok(spec.api.environment.PROXY_KEY === spec.web.environment.PROXY_KEY);
  assert.ok(
    !spec.api.environment.ADMIN_URL &&
      !spec.api.environment.DEMO_ROOT &&
      !spec.worker.environment.SIGN_KEY,
  );
  assert.equal(
    spec.api.depends_on.migrate.condition,
    "service_completed_successfully",
  );
  const plan = JSON.parse(
    capture("build", "--print", "api", "migrate", "web"),
  ).target;
  for (const name of ["api", "migrate", "web"]) {
    const f = plan[name].dockerfile;
    assert.ok(existsSync(f), "Missing " + name + " Dockerfile");
    assert.ok(
      f.endsWith(name === "api" ? "native.Dockerfile" : "web.Dockerfile"),
    );
  }
  assert.equal(plan.migrate.target, "source");
  const manifest = JSON.parse(readFileSync("vcpkg.json"));
  assert.ok(
    readFileSync("infra/docker/native.Dockerfile", "utf8").includes(
      manifest["builtin-baseline"],
    ),
  );
  console.log(
    "Compose services, ports, startup dependencies and three build targets verified.",
  );
}
function requireEngine() {
  const context = run(
    docker,
    ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 10000 },
  ).trim();
  if (
    !/^(unix|npipe):/.test(process.env.DOCKER_HOST || context) ||
    !/^(unix|npipe):/.test(context)
  )
    throw Error("Use a local Docker context for loopback testing.");
  const ready = () => {
    const r = spawnSync(docker, ["info", "--format", "{{.OSType}}"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    });
    return r.status === 0 && r.stdout.trim() === "linux";
  };
  if (ready()) return;
  if (windows) {
    const vm = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-CimInstance Win32_ComputerSystem).HypervisorPresent",
      ],
      { encoding: "utf8", windowsHide: true, timeout: 15000 },
    );
    if (vm.stdout?.trim() === "False")
      throw Error(
        "Windows has no active hypervisor. Restart after enabling Virtual Machine Platform, then run Deploy-Strata.cmd again.",
      );
    run(docker, ["desktop", "start", "--timeout", "180"], { timeout: 195000 });
  }
  if (!ready()) throw Error("A running local Docker Linux engine is required.");
}
function backupCheck() {
  const id = randomUUID().replaceAll("-", "");
  const file = resolve(".local", "compose-" + id + ".dump");
  const dest = "restore_" + id;
  const output = openSync(file, "wx", 0o600);
  try {
    run(docker, ["compose", ...postgres("pg_dump", "-Fc", "postgres")], {
      stdio: ["ignore", output, "inherit"],
    });
  } finally {
    closeSync(output);
  }
  compose(...postgres("createdb", dest));
  const input = openSync(file, "r");
  try {
    run(
      docker,
      [
        "compose",
        ...postgres(
          "pg_restore",
          "-d",
          dest,
          "--single-transaction",
          "--exit-on-error",
        ),
      ],
      { stdio: [input, "inherit", "inherit"] },
    );
    run(
      docker,
      ["compose", ...postgres("psql", "-d", dest, "-v", "ON_ERROR_STOP=1")],
      {
        input: readFileSync("infra/backups/verify.sql"),
        stdio: ["pipe", "inherit", "inherit"],
      },
    );
    compose(
      ...postgres(
        "psql",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "INSERT INTO backup_status(filename) VALUES('compose-" + id + ".dump')",
      ),
    );
    console.log("Verified backup at " + file);
  } finally {
    closeSync(input);
    // Only remove this invocation's verifier. Keep the archive for recovery.
    compose(...postgres("dropdb", dest));
  }
}
async function verify() {
  compose("exec", "-T", "worker", "worker", "--health");
  const ca = resolve(".local", "container-root.crt");
  const root = capture(
    "exec",
    "-T",
    "web",
    "cat",
    "/data/caddy/pki/authorities/local/root.crt",
  );
  assert.match(root, /^-----BEGIN CERTIFICATE-----/);
  writeFileSync(ca, root, { mode: 0o600 });
  run(process.execPath, ["tests/browser.mjs"], {
    env: { ...process.env, STRATA_TEST_CA: ca },
  });
  const test = (...args) =>
    compose("run", "--rm", "--no-deps", "migrate", ...args);
  test("npm", "test");
  test("node", "tests/onboarding.mjs");
  test("node", "tests/expiry.mjs");
  compose("exec", "-T", "worker", "worker", "--health");
  backupCheck();
  console.log("Docker deployment and recovery checks passed.");
}
async function main() {
  const flags = process.argv.slice(2);
  if (
    flags.some((k) => !["--preflight", "--verify-only"].includes(k)) ||
    flags.length > 1
  )
    throw Error("Use no flag, --preflight or --verify-only");
  preflight();
  if (flags.includes("--preflight")) return;
  requireEngine();
  if (!flags.includes("--verify-only")) {
    compose("build", "api", "migrate", "web");
    compose(
      "up",
      "--no-build",
      "-d",
      "--wait",
      "--wait-timeout",
      "420",
      "api",
      "worker",
      "web",
    );
  }
  compose("ps");
  await verify();
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
