#!/usr/bin/env bash
# New, isolated simulator per run. Never connect to an existing database.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mode=${1:-verify}
[[ "$mode" == verify || "$mode" == demo ]] || exit 2
private_dir=$(mktemp -d /tmp/strata-security.XXXXXXXX)
export STRATA_INBOX="$private_dir/inbox"
mkdir "$STRATA_INBOX"
export STRATA_OTP_KEY="$(openssl rand -hex 32)"
export STRATA_TLS_STORE="file:$private_dir/local.p12"
export STRATA_TLS_PASSWORD="$(openssl rand -hex 22)"
export STRATA_XE_PASSWORD="Xe$(openssl rand -hex 12)"
export STRATA_DB_PASSWORD="App$(openssl rand -hex 12)"
export COMPOSE_PROJECT_NAME="strata-core-$(openssl rand -hex 6)"
compose() { docker compose -f compose.yaml -p "$COMPOSE_PROJECT_NAME" "$@"; }
cleanup() {
    if [[ -n "${server_pid:-}" ]]; then kill "$server_pid" 2>/dev/null || true; fi
    if [[ "$private_dir" == /tmp/strata-security.???????? ]]; then rm -rf -- "$private_dir"; fi
    compose down --volumes
}
trap cleanup EXIT
keytool -genkeypair -alias strata -keyalg RSA -keysize 2048 -storetype PKCS12 \
    -keystore "$private_dir/local.p12" -storepass:env STRATA_TLS_PASSWORD -validity 2 \
    -dname "CN=localhost" -ext SAN=dns:localhost,ip:127.0.0.1
mvn -B -ntp clean package -DskipTests
jar=target/core-1.0.0-SNAPSHOT.jar
java -jar "$jar" seed-simulation
compose up -d --wait --wait-timeout 360 xe
printf 'define app_password = %s\n@/strata/install.sql\n' "$STRATA_DB_PASSWORD" |
    compose exec -T xe sqlplus -s -L / as sysdba
compose exec -T xe sqlplus -s -L / as sysdba < "$STRATA_INBOX/users.sql"
rm -- "$STRATA_INBOX/users.sql"
address=$(compose port xe 1521)
export STRATA_JDBC_URL="jdbc:oracle:thin:@//$address/XEPDB1"
if [[ "$mode" == demo ]]; then
    printf 'STRATA BANK SIMULATION\nOpen https://127.0.0.1:8443\nPrivate simulation inbox: %s\n' "$STRATA_INBOX"
    java -jar "$jar"
    exit
fi
export STRATA_REGRESSION_PASSWORD="Test$(openssl rand -hex 12)"
printf 'define test_password = %s\n@/strata/test-access.sql\n' "$STRATA_REGRESSION_PASSWORD" |
    compose exec -T xe sqlplus -s -L / as sysdba
mvn -B -ntp verify
compose exec -T xe sqlplus -s -L / as sysdba @/strata/verify.sql | tee target/oracle-checks.log
grep -q 'STRATA MODULE 1 VERIFIED' target/oracle-checks.log
