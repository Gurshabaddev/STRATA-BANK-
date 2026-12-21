#!/bin/sh
set -eu
umask 077
file="strata-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T postgres pg_dump -U postgres -Fc postgres > "$file"
docker compose exec -T postgres pg_restore --list < "$file" >/dev/null
docker compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -c "insert into backup_status(filename) values('$file')"
echo "$file"
