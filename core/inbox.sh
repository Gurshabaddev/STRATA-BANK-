#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $# == 2 && $1 == /tmp/strata-security.???????? && -O $1 && ! -L $1 ]] || {
    echo "Use the private session directory printed by the demo, then the message name." >&2
    exit 1
}
export STRATA_INBOX="$1/inbox"
STRATA_DELIVERY_KEY=$(<"$1/delivery.key")
export STRATA_DELIVERY_KEY
exec java -jar target/core-1.0.0-SNAPSHOT.jar read-simulation "$2"
