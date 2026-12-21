# Permission matrix

| Principal | Read scope | Mutating authority |
| --- | --- | --- |
| Customer | Held accounts and own requests | Debit where permitted, fund approved deposits, repay loans, change mandates, manage cards, nominees, profile and payees |
| Owner | Selected organisation | Initiate, check another maker, assign non-owner roles configure approval counts, trade and FX requests, issue and revoke balance keys |
| Finance Manager, Approver | Selected organisation | Check other makers’ payments and FX quotes. Finance managers can compare statement imports. |
| Accountant, Initiator | Selected organisation | Prepare, schedule and cancel own instructions, templates, payees, trade cases and FX quotes. Accountants can reconcile imports. |
| Auditor, Read-only | Selected organisation | No company mutations |
| Employee | Assigned branch and own activity | Register, open attached evidence, verify, service, handle cash, request account changes |
| Manager | Assigned branch | Review accounts, high-value counter transactions, loan terms, trade applications, cases and branch employees |
| Administrator | Bank-wide | Provision branch and company users, configure limits and rates, reassign staff, change memberships and restrict operations, manage access, investigate and post reasoned reversals |

Users manage their own sessions, credentials, authenticator and simulated notification channels. Administrators cannot create more administrators through provisioning. A role change cannot turn an application verifier into the final reviewer of that same request. Individual operation restrictions can remove authority from a user. They cannot add authority beyond a role. A membership or permission change ends affected sessions. Approvers cannot approve their own instructions or vote twice. Three checks require three eligible users other than the maker. The base role controls portal entry. Organisation membership controls business actions. The system refuses organisation IDs without a matching membership.

The SQL role strata is restricted by infra/postgres/grants.inc. Database owner access can change the schema and must remain separate from bank administration.
