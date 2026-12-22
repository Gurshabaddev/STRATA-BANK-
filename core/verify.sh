#!/usr/bin/env bash
# New, isolated simulator per run. Never connect to an existing database.
set -euo pipefail
cd "$(dirname "$0")"
export STRATA_XE_PASSWORD="Xe$(openssl rand -hex 12)"
export STRATA_DB_PASSWORD="App$(openssl rand -hex 12)"
export COMPOSE_PROJECT_NAME="strata-core-$(openssl rand -hex 6)"
compose() { docker compose -f compose.yaml -p "$COMPOSE_PROJECT_NAME" "$@"; }
trap 'compose down --volumes' EXIT
compose up -d --wait --wait-timeout 360 xe
printf 'define app_password = %s\n@/strata/install.sql\n' "$STRATA_DB_PASSWORD" |
    compose exec -T xe sqlplus -s -L / as sysdba
address=$(compose port xe 1521)
export STRATA_JDBC_URL="jdbc:oracle:thin:@//$address/XEPDB1"
mvn -B -ntp clean verify
compose exec -T xe sqlplus -s -L / as sysdba @/strata/verify.sql | tee target/oracle-checks.log
grep -q 'STRATA MODULE 1 VERIFIED' target/oracle-checks.log
