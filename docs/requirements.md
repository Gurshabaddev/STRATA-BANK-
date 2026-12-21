# Scope and verification

| Requirement | Implementation | Evidence |
| --- | --- | --- |
| Four clients and six experiences | apps/web-* and packages/ui | tests/browser.mjs |
| Customer and employee login | services/api/auth.hpp and security.hpp | tests/api.test.mjs, tests/security.cpp, tests/expiry.mjs |
| Ownership, maker-checker, account lifecycle | SQL migrations 001–014 | tests/bank.test.mjs |
| Ledger, deposit maturity, loan EMI | post, run_jobs, create_loan | tests/bank.test.mjs |
| Transfer and statement journeys | packages/ui/payments.tsx and common.tsx | tests/journeys.mjs |
| Synthetic seed | 005_demo.sql | seed checks and role sign-ins |
| Card billing and collections, deposits, arrears and approval independence | 008, 009, 012 and 014 | tests/products.test.mjs |
| KYC evidence, TOTP, recovery, credentials, access and provisioning | services/api and 009–012 | tests/isolated.mjs and tests/onboarding.mjs |
| Trade, FX, reports, reconciliation, scoped API keys and notification preferences | 009–013 and four portal entry points | tests/products.test.mjs and tests/mobile.mjs |
| Secure local virtual hosts | infra/docker/Caddyfile and scripts/tls.mjs | All four hostnames and secure cookies verified locally |
| Infrastructure | Compose, Vite, CMake, vcpkg and GitHub Actions | [Hosted Ubuntu run](https://github.com/gsingh21-be24/STRATA-BANK-/actions/runs/50795228589), scripts/deploy.mjs and Windows checks |
| Delivery and recovery | scripts/start.mjs, scripts/backup.mjs, tests/recovery.mjs and infra/backups | [runbook](deployment.md) |

See [development status](../DEVELOPMENT_STATUS.md) for verification boundaries. Only synthetic bank data belongs in this workspace.
