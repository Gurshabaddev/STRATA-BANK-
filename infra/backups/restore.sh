#!/bin/sh
set -eu
test -f "$1"
db="restore_$(date -u +%Y%m%d%H%M%S)"
docker compose exec -T postgres createdb -U postgres "$db"
docker compose exec -T postgres pg_restore -U postgres -d "$db" --single-transaction --exit-on-error < "$1"
docker compose exec -T postgres psql -U postgres -d "$db" -v ON_ERROR_STOP=1 < infra/backups/verify.sql
echo "Restored to separate database $db"
