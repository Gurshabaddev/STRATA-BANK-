# STRATA BANK · Module 1

**Educational simulation. Use fictional identities and simulated INR only.**

This is the internal accounting service. It runs independently of the original portals and PostgreSQL stack. There are no HTTP endpoints, payment network connections or public logins. The Java entry points trust the testing harness to provide the actor ID. The database checks that actor's role, branch and account rights. Authentication must be wired to a trusted server session before exposing the service.

## Run the tests

With Java 17 and Maven 3.9, run the following from the repository root.

```sh
mvn -f core/pom.xml clean package
```

On the prepared Windows workspace, `./core/unit.ps1` also finds the project-local JDK and Maven. Both commands run unit tests and package the jar. The packaged service has no interactive UI.

For the **full** run, use Bash on an x86-64 Linux host with Java 17, Maven, OpenSSL, Docker Engine and Compose v2 or later. On Windows use a working Docker Desktop Linux engine and WSL with the same command-line tools. The [GitHub Actions workflow](../.github/workflows/core.yml) runs this command on Ubuntu.

```sh
bash core/verify.sh
```

1. Compose creates a new isolated Oracle XE 21c instance, random credentials and a loopback-only port.
2. SQL*Plus creates the schema and fictional identities in an empty XEPDB1. The runtime account has session and package execution rights only. The owner cannot log in.
3. Maven runs both unit and real Oracle integration tests. A missing database fails verification. The tests post simulated money, so the verification script always provisions a new database.
4. SQL checks every committed posting, balance, reversal, audit link and request. A deliberate two-account error tests reconciliation even when the net trial balance is zero. The error is rolled back.
5. The script removes this run's containers and volumes, including on failure. Look for `STRATA MODULE 1 VERIFIED` and exit code zero. Maven reports and the SQL summary are under `core/target/`.

The tests create all necessary data. The test named `fictionalCashAndTransferDemo` opens two zero-balance accounts, deposits ₹10,000, transfers ₹2,500, and withdraws ₹500. Expected customer balances are ₹7,500 and ₹2,000. The expected increase in branch cash is ₹9,500 and the expected trial difference is ₹0.00.

## How a payment works

[CoreBank](src/main/java/bank/strata/core/CoreBank.java) validates exact positive amounts, starts a Spring transaction and calls [bank_core](oracle/bank_core.sql). Monetary values use Java `BigDecimal` and Oracle `NUMBER(19,2)`. Excess decimal places are rejected. No account can be overdrawn.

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
| Other, disabled and unassigned principals | No Module 1 authority |

[Fixtures](oracle/fixtures.sql) define training-only limits per customer account and operation. Internal transfers allow ₹1 lakh each and ₹2 lakh daily. Deposits and withdrawals each allow ₹5 lakh per transaction and ₹10 lakh daily. Limits reset at midnight in Asia/Kolkata. Reversals do not restore spent daily capacity. These are simulated internal policy choices. No NEFT, RTGS, IMPS or UPI payments run in this module.

The schema is in [schema.sql](oracle/schema.sql). The service does not implement onboarding, KYC, OTP, overdrafts, interest, EMI, customer-facing portals or backup and recovery. Those belong to later modules.
