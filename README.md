# STRATA BANK

**Banking Beyond Boundaries.**

A fictional Indian bank for local development and training. All users, money, cards, loans and payment rails are simulated. Do not enter real information. Do not expose the demonstration to the internet.

## Modules 1 and 2 · Java 17, Spring Boot and Oracle XE

Start with the [Java simulation and tests](core/README.md). The isolated HTTPS service uses fictional users, simulated verification codes and a disposable Oracle database. The existing C++ and PostgreSQL applications below run independently.

## Open the original demo

In this prepared Windows workspace, double-click Start-Strata.cmd or open PowerShell in the project folder and run the following command if the services are stopped.

```powershell
node scripts/start.mjs
```

| Application | Local address | Example login |
| --- | --- | --- |
| Public site | [Public website](http://127.0.0.1:5173) | Open access |
| Personal | [Personal banking](http://127.0.0.1:5174) | customer1 |
| Business | [Treasury](http://127.0.0.1:5175) | accountant, finance |
| Staff | [Operations](http://127.0.0.1:5176) | employee1, manager1, admin1 |

### Sign in

1. Double-click **Strata-Login.cmd** and type a seeded login ID such as `customer1`. In a private interactive PowerShell window you can also run `node scripts/demo.mjs customer1`. Leave the window open. It displays that identity's original demo password and six-digit transaction PIN.
2. Enter the ID and password in the corresponding portal. Copy the **16-character delivery reference** from the browser into the same console. Enter the resulting six-digit one-time code in the browser within three minutes. Close the console after use. To obtain just the code for a new reference, use **Strata-Code.cmd**.
3. Use the signed-in user's PIN to confirm commands. For a second person in the same portal use a separate browser profile or private window. After a credential change, use your new password and PIN. The helper can only reproduce initial seed credentials.
4. If you enable an authenticator, save the four recovery codes privately and use TOTP for subsequent logins. Using a recovery code resets enrolment and invalidates all remaining codes. This local console is a simulation of delivery. Keep it and the project folder private.

The previous shared demo credentials are retired. There are 60 seeded customers (customer1 through customer60), 20 branch employees (employee1 through employee20), managers manager1 through manager5 and administrators admin1 and admin2. For Meridian Textiles and Saffron Freight use owner, finance, accountant, maker, approver, auditor or viewer. The first two organisations share these authorised users. Company-specific memberships control their access. Use accountant3 to see only the third organisation.

## Try these workflows

1. **Personal transfer.** Sign in as customer1, choose Transfer, pick an existing payee and enter a small amount. Review, confirm with the PIN and check Statements. Download PDF or CSV. Newly added payees wait 30 minutes.
2. **Business approval.** As accountant, select Meridian Textiles. Prepare a vendor payment and submit the run. In another browser session, sign in as finance and open Approvals. Check the amount and recipient before approving. An owner can change future quorum requirements. For a three-checker test use accountant as maker with finance, approver and owner as checkers.
3. **Branch onboarding.** Apply for a savings account at Bandra Kurla Complex on the public site. Use synthetic details. Sign in as employee1, review the application in Work queue and verify it. As manager1 approve the verified application. Search Directory for the generated app. number and set the new login credentials under Activate.
4. **Servicing.** A public fixed or recurring deposit waits for customer funding after approval. Credit purchases appear in the card ledger. Make a partial repayment, inspect the outstanding balance and view a loan schedule or change the collection mandate. Delivery preferences create local email and SMS copies only.
5. **Treasury.** Submit a trade application for branch review, prepare an FX quote for a different authorised user to accept, or compare imported signed amounts with ledger references. An owner can issue and revoke short-lived read-only balance access.
6. **Oversight.** As admin1, inspect System health and Activity. To model an error correction, enter an eligible payment reference and reason under Transactions. A new journal links to the original.

## Docker and GitHub Actions

[View the verified Linux deployment run](https://github.com/gsingh21-be24/STRATA-BANK-/actions/runs/50795228589) or [check the latest workflow status](https://github.com/gsingh21-be24/STRATA-BANK-/actions/workflows/ci.yml). The runner builds and tests a temporary stack. The bank runs locally on your own machine.

On the prepared Windows host, finish any pending Windows restart before opening **Deploy-Strata.cmd**. This starts Docker Desktop if needed, builds and launches the six Compose services, then verifies HTTPS, browser navigation, the API, database, worker and recovery. Allow time for the first Linux dependency build and the three-minute OTP expiry test. The Docker volumes are separate from the existing native demo.

On a fresh Docker host use the [deployment instructions](docs/deployment.md). Run `node scripts/deploy.mjs --preflight` to check the Compose model and build targets without running containers. The [workflow](.github/workflows/ci.yml) runs on push, pull requests or manual dispatch. It verifies an isolated stack and tears down its containers at the end.

## Build and verify

For the prepared workspace, use the bundled npm CLI with Node. On a normal developer installation, npm run build and npm test are equivalent.

```powershell
node .local/npm/bin/npm-cli.js run build
node .local/npm/bin/npm-cli.js test
node tests/browser.mjs
node scripts/check.mjs
```

A fresh machine needs the [deployment and recovery instructions](docs/deployment.md). For a Docker host, generate .env with node scripts/setup.mjs, configure the four local hostnames, then use docker compose up --build. The Windows native and Docker launchers use separate PostgreSQL and Redis instances.

## Project references

- [Delivery status and next commands](DEVELOPMENT_STATUS.md)
- [Architecture](docs/architecture.md), [requirements](docs/requirements.md) and [technical decisions](docs/adr/0001-stack.md)
- [Database](docs/database.md), [ER diagram](docs/er-diagram.md) and [banking rules](docs/banking-rules.md)
- [API reference](docs/api-reference.md) and [OpenAPI contract](docs/openapi.json)
- [Security model](docs/security.md) and [role permissions](docs/role-permissions.md)
- [Testing](docs/testing.md), [performance](docs/perf.md) and [research](docs/research/public-journeys.md)
