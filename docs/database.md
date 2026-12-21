# Database

The migrations in infra/postgres run alphabetically in one transaction under scripts/migrate.mjs. A migrations table records applied filenames. Add a new file to change an installed schema. Never replay the seed against a populated schema. The local Windows kit uses embedded PostgreSQL 19 beta binaries. Compose specifies PostgreSQL 17. The schema needs PostgreSQL 15 or newer for NULLS NOT DISTINCT.

| Domain | Main relations | Important invariant |
| --- | --- | --- |
| Identity | users, roles, permissions, role_permissions, user_roles, sessions, device_history, recovery_codes, restrictions | One base role per login. Session expiry and revocation are authoritative. |
| Branch | branches, employees, customers, requests, kyc_documents, documents, document_reads, assessments | Staff reads use the employee's branch except for bank-wide administration. |
| Business | businesses, organisations, organisation_users, templates, trade_cases, fx_quotes, statement_imports, api_keys | A membership key combines organisation and user. Approval count belongs to the organisation. |
| Products | accounts, account_holders, nominees, cards, card_events, bills, loans, instalments, deposits | Joint debit authority is explicit. Deposit accounts cannot be selected for transfers. |
| Payments | beneficiaries, orders, approvals, transactions, ledger_entries, receipts | Unique order journal, unique voter, unique actor and idempotency key, unique reversal link. |
| Oversight | audit_logs, notifications, fraud_alerts, fraud_cases, risk_scores, backup_status, worker_status | Cases accumulate notes. Corrections append linked journals. |
| Accounting | chart, gl_lines, trial_balance | Every classified journal must net to zero. |
| Delivery | channel_preferences, simulated_messages | Each recipient has personal preferences. A notification can produce at most one copy per channel. |
| Policy | settings, transaction_limits, interest_configurations | Rates use basis points. Amounts use signed 64-bit paise. |

The balance function sums ledger entries. The reconciliation view exposes leg counts and net paise for each journal. Deferrable constraint triggers check these properties on commit. Statement triggers reject changes and truncation of protected records. The application role has no write access to the journal tables or permission to invoke the internal posting primitive. The migration owner is a separate trust boundary.

The seed numbers follow deterministic insertion order. In a fresh seed, customer1 has savings account 510200000002. The single Treasury account offsets synthetic issuance and redemptions. It is excluded from customer and branch screens. Dates use the database time zone and the UI formats dates for India.

## Upgrades

Migrations 001–007 establish the base engine, role scoping and immutable seed. Migration 008 adds servicing and accounting. Migrations 009–012 add provisioning, access, read models and customer funding of approved deposits. Migration 013 adds the test delivery sink. Migration 014 keeps verifiers independent after role changes, rechecks overdue instalments at approval and excludes failed attempts before limiting worker batches.

The migration runner reapplies grants.inc to expose only the outer functions to the application role. Older command and dashboard functions remain private implementation details. It also prepares individual Argon2id hashes for uninitialised seed identities or duplicates of the original shared hash pair. It leaves unique credentials and new applicants untouched. Affected sessions are revoked.
