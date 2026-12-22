# STRATA BANK · delivery status

## Modules 1 and 2 · Java 17 and Oracle XE

The [new Java service](core/README.md) covers the ledger, sign-in, simulated MFA, permissions and audit events. The [Oracle XE workflow](.github/workflows/core.yml) verifies both modules. The older deployment, backup and portal results below apply to the original C++ and PostgreSQL system only.

## Original simulation

**Version 3 · 21 December 2026 · Operational local banking simulation**

[GitHub Actions verified the Linux Docker deployment](https://github.com/gsingh21-be24/STRATA-BANK-/actions/runs/50795228589) on commit `95bc705`. The test stack was removed after verification. The Windows workspace runs four Vite applications, six customer and staff experiences, a C++20 Drogon API, a separate C++ worker, PostgreSQL and Redis. All financial activity and identity data are fictional. Use the [demo guide](README.md) for login, the [runbook](docs/deployment.md) for a new installation and the [test guide](docs/testing.md) to reproduce the checks.

## Open the local applications

| Portal | Address | Example login |
| --- | --- | --- |
| Public | [Website](http://127.0.0.1:5173) | Open access |
| Personal | [Online banking](http://127.0.0.1:5174) | customer1 |
| Business | [Treasury](http://127.0.0.1:5175) | accountant makes the payment, finance checks it |
| Operations | [Staff portal](http://127.0.0.1:5176) | employee1, manager1, admin1 |

Launch **Start-Strata.cmd** if stopped. Keep the server console open. Double-click **Strata-Login.cmd** in the project folder and enter a seeded ID to see that user's initial password and PIN privately. Sign in on the corresponding site, then paste the browser's 16-character delivery reference into the console. Enter the resulting six-digit code in the browser within 180 seconds. For enrolled accounts use the authenticator. The previous shared password and PIN are retired. Use different browser profiles for two people in one portal.

## Development log

1. The original delivery established four routed React and TypeScript apps, a shared design system, C++20 services and migrations 001–007. It included the immutable double-entry journal, idempotent transfers, payees, three approval levels, linked reversals, branch operations, roles, service requests, deposits, loan schedules, statements and restore verification. A fresh seed includes 5 branches, 20 employees, 5 managers, 2 administrators, 60 personal customers, 10 organisations, 118 logins, 106 accounts including treasury and 1,685 journals.
2. Migrations 008–012 add assessment and repayment of loans, mandates and overdue tracking, debit and credit purchases, billing, repayments and charges. They also add nominees, encrypted application attachments with review records, explicit funding after deposit approval, trade review, independent FX acceptance, imported statement comparison and owner-issued read-only keys.
3. Administration now supports staff and company provisioning, membership changes, per-user restrictions, risk scores, scoped search and paging, a reporting chart, trial balance, scheduler heartbeat and outbox status. Migrations 013–014 add opt-in local email and SMS copies, independent approvals after role changes, a fresh arrears check at disbursement and fair handling of failed collection batches.
4. The credential upgrade generates individual Argon2id hashes for seed accounts. The API returns a reference for separate local delivery. TOTP enrolment issues one-use recovery codes. Credential rotation invalidates sessions and pending challenges. Native launchers restrict child environments. Caddy supplies trusted proxy addresses. The API reuses per-thread database connections. Worker publication failures can retry independently of financial jobs.
5. A PostgreSQL 17 mobile repayment initially failed during deferred journal verification. The constraint function now runs under a restricted search path with the required owner privileges. The application role still lacks direct ledger access. A regression forces the deferred checks under that role. Both tested PostgreSQL versions passed after this fix.
6. Installed per-user Docker Desktop 4.103.0, Docker CLI 29.10.2, Compose 5.8.1 and Microsoft WSL 3.0.5.0 with kernel 6.18.58.1-1. DISM enabled Virtual Machine Platform and the WSL optional feature with exit code 3010. Firmware virtualization is enabled. Windows reports a pending restart, and the hypervisor is still inactive in this boot.
7. Added a deployment runner and Windows launcher, worker readiness probe and negative Redis check, container onboarding tests, scoped rollback test and HTTPS browser verification. Enabled the pinned vcpkg picojson and C++17 Redis features. Added build plan checks and pinned the workflow actions. Published the source to the [project repository](https://github.com/gsingh21-be24/STRATA-BANK-) after checking the export for local credentials and runtime data.
8. The [first Linux build](https://github.com/gsingh21-be24/STRATA-BANK-/actions/runs/50741565268) stopped while building libsodium. The Ubuntu image now includes autoconf-archive and libtool-bin. A new run built the native services and all frontend bundles, waited for migrations and service health, ran the tests and restored two logical backups.

## Verification completed

| Check | Recorded outcome |
| --- | --- |
| Native build and frontend build | CMake, Ninja and GCC 16 compiled the API, worker and authentication test. CTest passed 1/1. Strict TypeScript and all four Vite production builds passed. |
| Standard regression | **30/30 passed** with zero skips. Includes 6 API and role checks, 12 core database groups and 12 product and operational groups. Concurrent debits, idempotency, billing cutoffs, failed collection backlog and self-approval protections are covered. |
| Authentication | Real 181-second expiry rejected the old code. Branch onboarding, activation, first sign-in, independent TOTP, recovery, disablement and session revocation passed. Trial users were disabled. |
| Browser tests | Chrome visited the public site at 390 and 1430 pixels and navigated all five private experiences. The payment journey verified personal and business posting, independent approval, PDF and CSV downloads and linked reversals. Each run preserves four journals. |
| Isolated service and mobile | Fresh seed, 14 migrations, restricted journal checks, encrypted evidence review, access boundaries, provisioning, key revocation and all six production-bundle experiences at 390 px passed. This pass measured 22 ms median and 37 ms p95 at concurrency eight. See [measurement limits](docs/perf.md). |
| PostgreSQL 17.12 | On an independent Windows cluster, both database suites passed 24/24. The mobile test timed out during a Windows installation. The rerun with an explicit MFA response assertion passed the restricted-role checks, API journeys and all six mobile experiences. |
| HTTPS and infrastructure | Caddy validated all four development hostnames on loopback and the login cookies carried Secure, HttpOnly and SameSite Strict. The installed Docker CLI validated Compose and generated all three build targets. Actionlint 1.7.12 passed. Chrome verified all portal sign-ins over TLS. The HTTPS test shut down its temporary services and left system trust and host mappings unchanged. |
| [Hosted Ubuntu deployment](https://github.com/gsingh21-be24/STRATA-BANK-/actions/runs/50795228589) | Passed Linux vcpkg and CMake builds, CTest 1/1, startup of the six-service Compose project, all four HTTPS hosts, all five authenticated experiences and 30/30 regression tests with no skips. The runner also verified onboarding, authenticator recovery, real OTP expiry, the cross-platform backup check and the Unix backup and restore scripts. Compose teardown succeeded. |
| Recovery and integrity | Latest local snapshot restored to a separate database and to a new cluster. **1,705 journals, zero invalid journals, zero trial-balance difference**. Verified restricted reads, denied ledger writes and session invalidation in recovery. |

At handoff the live demo had 123 users and 111 accounts including disabled onboarding trials. All four URLs and proxied health endpoints responded. The worker heartbeat was fresh. There were no negative non-treasury balances, unbalanced reporting journals, overdue scheduled orders, overdue instalments or pending notifications. These counts change as the simulator is used.

## Verification boundaries and remaining work

- There is no external money movement, card network, identity screening, independent email or SMS service, live market data or regulatory certification. The private console models a delivery channel on the same machine. Upload only synthetic evidence. Underwriting, card charges, treasury and risk rules are illustrative. Trade and FX decisions do not settle or issue instruments. See [banking rules](docs/banking-rules.md).
- The prepared Windows database uses a PostgreSQL 19 beta distribution. PostgreSQL 17.12 was tested separately. Windows must restart for the installed WSL 2 engine. Docker Desktop startup timed out during this boot. No Ubuntu distribution was registered before the restart. Linux container compilation, startup and recovery passed on GitHub. Local Docker Desktop runtime verification remains pending until a Windows restart. The native demo continues to run independently. The source archive excludes binaries, installed dependencies, runtime data, keys, credentials and backups.
- Browser and API tests exercise representative workflows. They do not cover every possible input or establish production load capacity, high availability, external audit durability or independent security assurance. Keep the deployment private.

## Resume commands

For the existing workspace, run the first command if needed and the other commands in a second PowerShell terminal.

```powershell
node scripts/start.mjs
node scripts/check.mjs
.\scripts\cmake.ps1
node .local/npm/bin/npm-cli.js run build
node .local/npm/bin/npm-cli.js test
node tests/isolated.mjs --mobile
node tests/postgres17.mjs --mobile
```

After Windows restarts, use **Deploy-Strata.cmd** from this workspace. The launcher checks for a local Linux engine, starts Docker Desktop if needed and verifies the full stack. The equivalent commands in a fresh terminal are below.

```powershell
wsl --status
node scripts/deploy.mjs --preflight
node scripts/deploy.mjs
```

Verify the mapped HTTPS names in the [runbook](docs/deployment.md) and inspect the [hosted workflow](https://github.com/gsingh21-be24/STRATA-BANK-/actions). The [API reference](docs/api-reference.md) and [OpenAPI contract](docs/openapi.json) cover 17 HTTP paths and 42 command names.
