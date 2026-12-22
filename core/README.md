# STRATA BANK · Core banking and security

**Educational simulation. Use fictional identities and simulated INR only.**

This Java 17 simulation runs independently of the original C++ portals and PostgreSQL stack. Module 1 provides accounting. Module 2 protects access with Spring Security, an Oracle session and simulated MFA. The service binds to the loopback interface and never calls a payment network, SMS provider or email provider.

## Try the login screen

Use Bash on x86-64 Linux with Java 17, Maven 3.9, OpenSSL, Docker Engine and Compose v2 or later. Windows needs a working WSL 2 Linux environment and Docker engine. Start in the repository root.

```sh
bash core/verify.sh demo
```

1. Wait for the server to start. Open [the simulator](https://127.0.0.1:8443). It uses a new self-signed certificate for this local run. The browser may display a certificate warning. Keep the simulator local.
2. In a second terminal at the same repository root, run the exact inbox command printed by the launcher. It includes the random run directory and the filename `alice.password`. This displays the fictional password. Leave the first terminal running.
3. Sign in as `alice` using that password. Replace the filename in the inbox command with the complete `.msg` name shown on the verification page. Enter the six-digit code. The password and code are never returned over HTTP.
4. Try **Recent sign-ins**, **Renew session**, **Change password** or **Sign out**. The initial password file is a one-time setup aid and does not change when you rotate a password. Keep the new fictional password for the rest of that run.
5. To see audit events, sign in as `auditor` with `auditor.password` and its corresponding message. For `admin`, use `admin.password` and then `admin.totp` to display the current simulated authenticator code.
6. Stop the launcher with Ctrl+C. It removes the disposable database, credentials, inbox and local certificate. A new run starts with new secrets and seeded balances.

This simulates a second factor on the host computer. Anyone with access to the host account and its delivery key can read the training inbox. It is not an independent physical authenticator. No customer portal is connected yet.

## Security model

- Spring Security hashes passwords with Argon2id. The password policy accepts 12 or more characters up to 72 UTF-8 bytes. Both the initial password delivery and code messages are encrypted with AES-GCM. The local reader uses a separate private key.
- Login requires a code. Each delivered code expires in three minutes, allows three guesses and is consumed once. A replacement invalidates the old code. Issuance has a 15-second cooldown while a challenge is outstanding. Administrator TOTP steps last 30 seconds. Verification accepts the current or preceding step and rejects a previously used step.
- Five failed password or code checks lock the identity for ten minutes. A successful login resets the count. The loopback service also limits login, MFA and password submissions independently to 60 requests per minute each.
- One session per user can be active at a time. Logout, a new login, password rotation, disabling the actor or changing a role revoke previous access. Sessions expire after 15 minutes idle or eight hours total. Renewal rotates the session and renewal cookies together and clears pending transfer challenges. Cookies use Secure, HttpOnly and SameSite Strict. State-changing requests require a CSRF token.
- The application account has execution rights only on [bank_gate](oracle/bank_gate.sql). Oracle resolves the actor from the session digest and rechecks roles, account ownership and branch scope. The direct actor-ID interface is confined to a separate account created for regression runs. No test account with these database privileges is created in demo mode.
- Login outcomes, failed checks, expired or reused codes, denied actions, successful reads, changes, approvals and ledger activity use the append-only audit log. Recent sign-ins show the last ten browser families for the active identity. This is a descriptive record derived from the browser header, not proof of device identity.

### Application interface

The page handles sign-in, session controls and audit inspection. The account and payment calls below connect the existing ledger to authentication. They do not implement the future personal or employee portals.

| Method and path | Access and behaviour |
| --- | --- |
| `GET /api/csrf` | Fetch a CSRF token. Send it with the cookie and the `X-XSRF-TOKEN` header on every POST. |
| `POST /api/login`, `POST /api/mfa` | Send username and password, then the returned reference and the separate code. |
| `GET /api/me`, `GET /api/devices` | Current username, role and recent sign-ins. |
| `POST /api/refresh`, `POST /api/logout`, `POST /api/password` | Rotate both cookies, revoke access or change a password using the current password. |
| `GET /api/audit` | Auditor or administrator only. The page displays the latest 100 events. |
| `GET /api/accounts/{id}/balance`, `GET /api/receipts/{id}` | Bank-wide, branch or holder scope checked by Oracle. |
| `POST /api/transfers/challenge` | Customer only. Send source, target, exact amount and idempotency key. The training accounts are 1002 for Alice and 1003 for Bob. |
| `POST /api/transfers/confirm` | Send only reference and code. The database uses the original payment details and session and checks limits before posting. |

## Run the tests

With Java 17 and Maven 3.9, run the following from the repository root.

```sh
mvn -f core/pom.xml clean package
```

On the prepared Windows workspace, `./core/unit.ps1` also finds the project-local JDK and Maven. Both commands run unit tests and package the jar.

For Java and Oracle tests run `bash core/verify.sh`. For the full [GitHub Actions workflow](../.github/workflows/core.yml) include Node 24, Playwright and Chrome on the Linux host.

```sh
npm ci --ignore-scripts
STRATA_BROWSER_TESTS=1 bash core/verify.sh
```

1. Compose creates a new isolated Oracle XE 21c instance, random credentials and a loopback-only port.
2. SQL*Plus creates the schema and fictional identities in an empty XEPDB1. The owner cannot log in. Only the test run creates the separate fixture account.
3. Maven runs both unit and real Oracle integration tests. A missing database fails verification. The tests post simulated money, so the verification script always provisions a new database.
4. SQL checks every committed posting, balance, reversal, audit link and request. A deliberate two-account error tests reconciliation even when the net trial balance is zero. The error is rolled back.
5. The security checks verify application grants, credential formats and sign-in history against the audit trail. With browser tests enabled, Chrome exercises the packaged service at phone and desktop widths. The script removes this run's containers and volumes, including on failure. Look for both SQL verification markers and exit code zero. Maven reports and the SQL summary are under `core/target/`.

The tests create all necessary data. The test named `fictionalCashAndTransferDemo` opens two zero-balance accounts, deposits ₹10,000, transfers ₹2,500, and withdraws ₹500. Expected customer balances are ₹7,500 and ₹2,000. The expected increase in branch cash is ₹9,500 and the expected trial difference is ₹0.00.

## How a payment works

[SecurityService](src/main/java/bank/strata/core/SecurityService.java) validates an exact positive amount. After verification, the Oracle gate calls [bank_core](oracle/bank_core.sql) within a Spring transaction. Monetary values use Java `BigDecimal` and Oracle `NUMBER(19,2)`. Excess decimal places are rejected. No account can be overdrawn.

- The package checks permissions and claims a unique key per actor. Use the same key on a retry. Reusing a committed key with different fields fails. A rolled-back request leaves no claim.
- It locks the two accounts in ascending ID order, reads current balances, checks account state, limits and available cash, and posts one journal with a single amount. Debit and credit legs always derive from that amount.
- Cash deposits debit the branch vault and credit a customer. Withdrawals do the opposite. A transfer debits the sender and credits the recipient. A journal ID is also its receipt reference.
- The journal, both cached balances, successful audit event and request result commit together. Failed service attempts have a separate audit transaction. Reads and replays are logged too.
- Corrections require a new request and a different manager's approval. The package swaps the original legs exactly once. Original postings and audit events cannot be updated or deleted by the service.
- Trial balance compares total vault assets to total customer liabilities. Reconciliation independently rebuilds each balance from the ledger. Both checks are necessary.

## Fictional permissions

| Principal | Scope |
| --- | --- |
| Customers 1, 2 and 3 | Read held accounts and receipts, transfer from debit-authorised accounts |
| Tellers 10 and 13 | Open accounts for existing training customers, handle branch cash and request reversals |
| Managers 11, 12 and 14 | Read branch accounts, freeze or reactivate accounts, request and independently approve reversals |
| Auditor 20 and administrator 21 | Inspect ledger reports, balances, reconciliation and audit events without money movement |
| Business roles | Own security profile only until the business module |
| Guest, system, disabled and unassigned principals | No interactive sign-in |

[Fixtures](oracle/fixtures.sql) define training-only limits per customer account and operation. Internal transfers allow ₹1 lakh each and ₹2 lakh daily. Deposits and withdrawals each allow ₹5 lakh per transaction and ₹10 lakh daily. Limits reset at midnight in Asia/Kolkata. Reversals do not restore spent daily capacity. These are simulated internal policy choices. No NEFT, RTGS, IMPS or UPI payments run in this module.

The [ledger schema](oracle/schema.sql) and [security schema](oracle/security.sql) are separate. Onboarding, KYC, overdrafts, interest, EMI, full portals and Oracle backup and recovery belong to later modules.
