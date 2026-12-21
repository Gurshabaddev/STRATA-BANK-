# Local deployment and recovery

## Existing Windows workspace

Run from the repository root in PowerShell. Use Node 24.7 or newer in the Node 24 series. The supplied CLI is Node 24.22.3. The first migration prepares Argon2id hashes for 118 distinct identities. Allow that step to finish before opening a browser. When all services are already running, the start command checks migrations and returns. After a reboot it launches the services and keeps the frontend and API attached to the terminal.

```powershell
node scripts/start.mjs
```

The helper uses .local for binaries, logs, PostgreSQL files and dumps. Keep .env with its generated credentials and signing key outside source control. A different .env will not unlock an existing database. SQL uses port 55432, Redis 56379 and HTTP 8080. The web apps use 5173 through 5176. All are loopback listeners.

## Rebuild on a fresh Windows x64 machine

The optional portable development route needs Node 24.7+, Windows tar, Chrome for browser tests, network connectivity and permission to run downloaded executables. The toolchain downloader uses the UCRT64 package index and package SHA-256 values. Its packages can change over time. The Windows PostgreSQL build is a development beta. Prefer a disposable machine.

```powershell
node scripts/tools.mjs
node scripts/windows-tools.mjs
node .local/npm/bin/npm-cli.js ci
node scripts/setup.mjs
node scripts/local.mjs
node scripts/migrate.mjs
.\scripts\cmake.ps1
Copy-Item -LiteralPath build/api.exe -Destination .local/api.exe -Force
Copy-Item -LiteralPath build/worker.exe -Destination .local/worker.exe -Force
node .local/npm/bin/npm-cli.js run build
node scripts/start.mjs
```

The first downloader installs workspace-only npm and Postgres. The second fetches the compiler, libraries and Redis. On a transient failure rerun that downloader. Use --extract to extract previously cached packages again. If the terminal prevents PowerShell scripts, use an authorised development terminal. Stop the foreground API and worker before copying newly built native executables into .local. The CMake command uses Ninja and runs CTest. The original scripts/build.ps1 remains a direct GCC alternative. TypeScript or Vite-only changes can rebuild with node .local/npm/bin/npm-cli.js run build.

## Local HTTPS

With the CMake and web builds complete, leave PostgreSQL and Redis running. Run `node scripts/tls.mjs` to check the four HTTPS sites under Caddy, or append `--serve` to keep the proxy and its API available. This uses loopback ports 443 and 18085, downloads the portable proxy when needed, verifies its release checksum, and keeps its CA under .local/tls/data. The script uses [Caddy’s skip_install_trust option](https://caddyserver.com/docs/caddyfile/options#skip-install-trust). Checks supply the CA directly and route traffic through loopback with the correct TLS name. No global trust or DNS changes are required for tests.

Interactive HTTPS needs name resolution for the hostnames below and a dedicated test browser profile that trusts the verified development CA. The default local URLs in the README work without those changes. Keep the normal worker running for scheduling and delivery.

## Container route

The prepared Windows host has a per-user Docker Desktop installation and WSL 2. Windows must finish enabling Virtual Machine Platform before its Linux engine can run. If Windows asks for a restart, save your work and restart normally. Check `wsl --status` and `docker info`. Docker Desktop manages its own WSL environment. A separate Ubuntu distribution is optional.

In the prepared workspace use **Deploy-Strata.cmd**. The launcher finds the Docker executable in its per-user location, checks the local context and engine, starts Docker Desktop if necessary and runs the deployment and tests. Its loopback web ports are 80 and 443. Stop a separately running `scripts/tls.mjs --serve` first. The Windows-native portal ports can stay active.

For a fresh Linux Docker host, use Node 24.7+ with npm, recent Docker Compose with build plan support, and a local Linux engine. Use an isolated checkout and allow enough disk space for the vcpkg build. Database and Redis ports stay private. The automated HTTPS checks supply the development root directly to the test client. The isolated Chromium instance uses the verified server public keys and maps the four names to loopback. For interactive use, configure test DNS or a local hosts entry.

```text
127.0.0.1 www.stratabank.local online.stratabank.local business.stratabank.local operations.stratabank.local
```

```sh
npm ci
npm run build
node scripts/setup.mjs
npx playwright install --with-deps chromium
node scripts/deploy.mjs --preflight
node scripts/deploy.mjs
```

The default command keeps the deployment up after testing. To retest an existing container stack use `node scripts/deploy.mjs --verify-only`. The browser and database tests use seed accounts. Onboarding creates a disabled synthetic applicant. Backups from this runner use `.local/compose-<id>.dump`. Each restore uses a new verifier database that the runner drops after verification.

The GitHub Actions workflow uses Ubuntu, installs the locked JavaScript dependencies, builds the services, runs the same verification and additionally checks the Unix backup and restore commands. The final CI step shuts down the stack. A workflow run tests a disposable deployment. It does not make a public banking service available.

The web service listens on loopback ports 80 and 443. Caddy uses a development CA in its data volume. In an isolated test profile, verify the development root before trusting it. The certificate path inside the proxy is /data/caddy/pki/authorities/local/root.crt. Do not distribute the CA private key. Use HTTPS at each mapped host. This machine's hosts file and trusted root store have not been changed.

## Backup and restore

Use node scripts/backup.mjs for the existing Windows demo. It saves a PostgreSQL custom dump, restores it into a unique temporary database, checks reconciliation, drops only the verifier database and records a successful backup. Run `node tests/recovery.mjs` after a verified backup for a separate disposable cluster on port 55439. It checks the trial balance, role grants, session invalidation and access to a representative dashboard. To keep a recovery database, use the portable createdb and pg_restore executables against a new database. Supply the PostgreSQL password through a protected credential prompt.

```powershell
.local/ucrt64/bin/createdb.exe -h 127.0.0.1 -p 55432 -U postgres -W strata_recovery
.local/ucrt64/bin/pg_restore.exe -h 127.0.0.1 -p 55432 -U postgres -W --single-transaction --exit-on-error -d strata_recovery .local/REPLACE_WITH_FILENAME.dump
.local/ucrt64/bin/psql.exe -h 127.0.0.1 -p 55432 -U postgres -W -d strata_recovery -f infra/monitoring/integrity.sql
```

For Compose, run `sh infra/backups/backup.sh`, then pass the printed filename to `sh infra/backups/restore.sh <filename>`. Restore uses a separate database on the same cluster. The shared verification SQL validates journal and reporting totals, revokes restored sessions and exercises an application-role read. The application role must exist before restoring grants. Reconcile journals, verify user and product counts and test read access before any cutover. Secure backups separately from the signing, delivery and demo keys. Preserve the original environment for decryption and rotate compromised credentials with a migration. Never restore a dump into a live database. Sessions must be revoked and outstanding OTP challenges expired before reopening a recovered environment. Redis notification delivery can be repeated.

## Stop

For foreground development, Ctrl+C terminates Node and its attached services. The portable Redis and PostgreSQL servers are separate. Use pg_ctl stop -D .local/data -m fast and the authenticated Redis SHUTDOWN command for port 56379 when no other task is using them. For containers use docker compose down to preserve volumes.
