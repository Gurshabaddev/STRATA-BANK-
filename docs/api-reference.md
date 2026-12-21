# HTTP API

See [OpenAPI 3.1](openapi.json). The four frontends proxy /api to Drogon. Health and the balance feed use GET. Every other endpoint expects a JSON POST, a configured browser Origin, and X-Strata set to 1. Local Vite prefixes host cookies per application. Direct API requests use strata and renew. Keep cookies in the browser.

| Endpoint under /api | Input | Response |
| --- | --- | --- |
| health | None | ok after PostgreSQL and Redis probes |
| branches | Empty object | Public branch list |
| apply | product, branch, name, email, optional joint, message, evidence, amount, months, income and obligations | Reference |
| login | portal, login, password | challenge, totp and optional delivery reference |
| verify | challenge, code | Access and rotating refresh cookies |
| refresh, logout | Empty object | Rotate credentials or terminate session |
| dashboard | Optional numeric org | Actor, rights, authorised data and notices |
| command | op, data, key, pin, org | Result message or error |
| activate | Numeric id, password, newPin, manager pin | Initial activation |
| totp | pin and optionally code | Setup secret or confirmation with four recovery codes |
| page | section (entries, credits or audit), optional org, account, q, offset and limit (1–500) | Array of accessible rows |
| evidence | id of application | Sealed evidence returned as a decrypted file data URL to branch staff, with access logged |
| credentials | current password as current, replacement password as password, pin, newPin | Revocation of all sessions |
| provision | pin, login, name, role, password, newPin, branch or company and optional legal | Administrator creates staff or a corporate identity. A new owner can open an organisation with legal name and branch. |
| issue-key | org, label, pin | Owner sees a read-only bearer key once |
| feed | GET with Authorization header containing Bearer followed by a space and the issued key | Organisation ID, account numbers, balances and status |

Application uploads use the **evidence** field with a PDF or text data URL. The browser limits synthetic files to 48 KiB. For loans supply amount, months, income and obligations. For fixed and recurring deposits supply amount and months. Currency inputs are integer paise strings. Authenticator accounts accept a current six-digit TOTP or a 24-character one-use recovery code at verification. A recovery code resets authenticator enrolment and invalidates the rest of the set.

## Commands

Use a new UUID for each intentional command. Retain the same UUID if the result is uncertain. Specific IDs must come from the scoped dashboard. Amounts are digit strings in paise. A scheduled or failed order can return HTTP 200 with an explicit state in the result message. Refresh the dashboard to read the order state.

```json
{
 "op": "pay",
 "data": {"items":[{"source":2,"beneficiary":1,"amount":"10050","rail":"IMPS","memo":"Lunch","due":""}]},
 "org": 0,
 "key": "b419dfa3-3400-4004-8153-cfaa9fa27d4d",
 "pin": "<entered interactively>"
}
```

| Operation | data fields |
| --- | --- |
| pay, template | items array of source, beneficiary, amount, rail, memo and due in YYYY-MM-DD. Template also takes note. |
| beneficiaries, remove | items array of name and number, or id to remove |
| check, cancel, policy | id plus decision for check. Policy uses id for quorum. |
| deposit | account, kind Fixed or Recurring, amount, months |
| profile, revoke | note containing email, or session UUID |
| card | id, amount, blocked |
| request | kind, account, note, loan amount, months, income and obligations where applicable |
| register | Application fields excluding attachments |
| review | id and decision Verify, Resolve, Approve or Reject |
| cash, lifecycle | account, kind, note and cash amount when applicable |
| case, reverse | alert id, kind and note, or original ref and reversal note |
| user, assign, staff_role | id with active flag, or role and company or branch |
| config, branch | id in idle minutes and alerts flag, or note, city and code |
| limit, rate | kind, amount and daily, or kind and id in basis points |
| fund | id of approved deposit request and funding account as account |
| repay, mandate | loan id and next instalment number as instalment, or id and boolean enabled |
| purchase, cardpay | card id and amount. Purchases also need a merchant in note. |
| nominee | account id, relationship as kind and nominee name as note |
| restrict | user id, operation as kind and boolean deny |
| join, leave | user id and company ID as company. Joining requires a role as kind. |
| trade, trade_review | kind, amount, note, expires, or case id and decision Approved or Rejected |
| quote, book | currency as kind and hundredths of foreign units as amount, or quote id |
| import | lines containing ref and signed amount for each imported item |
| key_revoke | id of a key issued to the selected organisation |
| reassess | verified loan request id |
| alerts | email and sms booleans for local simulated delivery |

A 401 requires a fresh session, 403 signals a rejected security check, 422 indicates a rejected command, 429 requires a cooldown and 503 indicates service trouble. Retry a financial action only with the original key until you have reconciled its outcome.
