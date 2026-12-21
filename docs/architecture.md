# Architecture

Four Vite entry points build independent bundles. Public routes support browsing and intake. The three authenticated portals use shared session components with distinct product menus. Staff navigation comes from the authenticated role. The browser never chooses a staff role.

```mermaid
flowchart LR
 Public & Personal & Business & Operations --> Proxy
 Proxy --> Drogon
 Drogon --> Auth[Argon2id, OTP, TOTP and signed cookies]
 Auth --> Redis
 Drogon --> PostgreSQL
 PostgreSQL --> Ledger[Orders, journals and immutable entries]
 Worker --> PostgreSQL
 Worker --> Streams[Redis Streams]
```

## Boundaries

- The C++20 modular monolith exposes same-origin JSON through Drogon. Authentication and cookie handling live in services/api. SQL parameters flow through libpqxx. Domain operations live in PostgreSQL functions split across payments, operations, read models and permission migrations.
- Each of four request threads reuses its own PostgreSQL connection and Redis client. Requests open separate transactions. Redis handles expiring challenges, throttles and replay state. The API seals application evidence before it reaches PostgreSQL.
- PostgreSQL is authoritative. The worker polls approximately every ten seconds. Its first transaction handles scheduled orders, deposit maturities, loan instalments, card billing and its heartbeat. A separate transaction publishes up to 50 outbox items and creates opted-in local delivery copies. Redis Streams carries notification IDs. In-app notices read committed rows. Consumers should deduplicate by ID if a stream write succeeds and the database commit fails.
- Development uses loopback Vite proxies with per-application cookie prefixes. The Compose stack uses four HTTPS hosts with Caddy and host-only cookies. No payment traffic leaves the simulator.
- A fresh database runs all ordered SQL migrations and a fixture bootstrap. The migration role establishes grants. The API and worker never need the seed credential root. Reporting reads use scoped dashboard summaries and paged journal and audit queries. The accounting view classifies journal legs and separates principal, interest, clearing and charges.

See [schema](database.md), [permissions](role-permissions.md), [decisions](adr/0001-stack.md) and [limitations](../DEVELOPMENT_STATUS.md).
