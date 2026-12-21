# Performance and operation

The API reuses one database connection and Redis client per request thread. Four request threads perform synchronous I/O. Login and PIN checks include Argon2id verification. The worker runs in a separate process, skips locked work and commits financial servicing before attempting Redis publication.

## Local measurement

A run of `node tests/isolated.mjs --mobile` on this Windows workspace produced a median of **18 ms** and a 95th percentile of **34 ms** for 80 authenticated page requests at concurrency eight. PostgreSQL 17.12 runs ranged from 15 to 48 ms median and 29 to 78 ms p95 as concurrent machine activity varied. The requests use one scoped session and an empty result on an isolated seeded database. The test verifies response content. It does not establish sustained throughput, large-export performance or worst-case latency.

## Operating limits

The dashboard is a summary. It includes up to 100 journal lines, 250 audit rows when applicable, 20 sessions, 25 in-app notices and 50 simulated deliveries. Searchable statement, credit and audit reads use /page with up to 500 rows per request. The dashboard still includes complete accessible account, order and loan lists. For high-volume use, measure full dashboard cost and offset paging during concurrent inserts. Avoid treating pages from different requests as one snapshot.

Use `node scripts/check.mjs` and the administration health screen. Investigate a missing scheduler heartbeat, a rising outbox age, overdue collections or any journal imbalance. To profile the database, examine EXPLAIN (ANALYZE, BUFFERS) for dashboard, read_page and balance on an isolated seed. Include mixed writers and rollback checks before drawing capacity conclusions.
