# Test and verification guide

Run from the project root. The standard suite expects local PostgreSQL and a running API with the seeded users. In the prepared environment run node .local/npm/bin/npm-cli.js test. The test database user needs permission to create a separate database. Run on synthetic data only.

| Script | Coverage and side effects |
| --- | --- |
| tests/bank.test.mjs | Creates an isolated uniquely named database from the migrations, tests journal balancing, immutability, reversals, duplicate submissions, competing debits, access control, cooling, limits, risk flags, KYC, closure, deposits, EMI, cash, scheduled orders, card controls, permissions, multiple checkers and invalid batches. Drops only its test database. |
| tests/products.test.mjs | Exercises debit and credit purchases, month-end billing, charges, arrears, a queue of 100 failed collections, EMI collection, loan approval after role changes, deposits, nominees, fraud, reconciliation, trade, FX, keys, permissions, pagination and local notification delivery. Uses a disposable database. |
| tests/api.test.mjs | Real HTTP authentication and authorisation. Checks Argon2id, retries, replay, lockout, PINs, origin validation, refresh rotation, revocation scoped reads, worker heartbeat and rollback-only deferred journal validation under the restricted application role. Produces login audit records. Uses dedicated seeded customers for failure tests. |
| tests/security.cpp | Argon2id positive and negative verification, TOTP vector and Base32 encoding. CTest target or portable native test. |
| tests/expiry.mjs | Waits 181 seconds and requires a 401 for the expired one-time code. |
| tests/browser.mjs | Uses headless Chrome on Windows. Checks the public page at 390 and 1430 pixels, loads branches and navigates five authenticated role experiences. Stores local screenshots in .local. |
| tests/journeys.mjs | Posts two ₹10.05 demo payments, checks CSV and PDF downloads, maker-checker and ledger persistence, then posts linked corrections. Four journals remain as audit evidence. Requires default single approval on organisation 1. |
| tests/onboarding.mjs | Creates a synthetic application, verifies it through branch users, sets initial credentials, proves first login, enrols TOTP and checks an independently generated code. Checks one-use recovery, disables the trial user and verifies session revocation. |
| tests/isolated.mjs --mobile | Launches a temporary API on port 18084 against a fresh database. Forces deferred posting checks as the application role, confirms direct journal reads are denied and tests evidence protection and branch boundaries, provisioning, scoped feeds, rotation, stale challenges and restrictions. Measures 80 page reads, then opens all six experiences in Chrome using production bundles at 390 px. Uses development Redis and its normal throttles. |
| tests/postgres17.mjs --mobile | Downloads the pinned portable PostgreSQL 17 package when needed, starts a separate cluster on port 55437 and runs both database suites plus isolated service and mobile checks. |
| scripts/tls.mjs | Starts local Caddy with a private test CA. Verifies four independent production bundles, health, all five private dashboards, revocation and both Secure, HttpOnly, SameSite Strict cookies. Add --browser to exercise Chromium with the verified server keys. |
| tests/recovery.mjs | Restores the latest custom dump on an independent disposable cluster and verifies journal, trial balance, sessions, dashboard access and write restrictions. |
| scripts/check.mjs | Tests all four frontend URLs and proxied API health, reports reconciliation and outbox status. |
| scripts/backup.mjs | Verifies the local database dump with a separate restore and journal scan. |

Run each .mjs script by passing its path to Node. The scripted browser journeys use Chrome and expect the supplied untouched demo roles. If deliberately testing failure throttles several times in succession, wait for the three-minute retry window before the next run. Never disable the throttle to satisfy the test.

## Windows regression sequence

Keep the application stack running and use a second PowerShell terminal at the project root. CMake writes to build. Copy changed binaries as described in the [runbook](deployment.md) and restart the stack before exercising those versions.

```powershell
.\scripts\cmake.ps1
node .local/npm/bin/npm-cli.js run build
node .local/npm/bin/npm-cli.js test
node tests/browser.mjs
node tests/journeys.mjs
node tests/onboarding.mjs
node tests/expiry.mjs
node tests/isolated.mjs --mobile
node scripts/tls.mjs --browser
node scripts/check.mjs
node scripts/backup.mjs
node tests/recovery.mjs
node tests/postgres17.mjs --mobile
.local/ucrt64/bin/docker-compose.exe config --quiet
```

## Container checks

`node scripts/deploy.mjs --preflight` validates the Compose graph and generated build plan without starting a stack. `node scripts/deploy.mjs` builds and starts it. The worker probe runs `worker --health` and requires both a recent scheduler heartbeat and an available Redis instance. The PostgreSQL probe waits for the network listener. HTTPS checks run on the host and the test runner container uses the private API service. A fresh backup is restored and reconciled independently.

`actionlint .github/workflows/ci.yml` validates workflow syntax locally. A hosted run is separately recorded in GitHub Actions.

## Boundaries

The checks exercise a local simulation. These checks exclude live payment systems, real identity documents, external SMS delivery, multi-host recovery and independent penetration assessment. Navigation coverage alone does not verify every input and failure case.
