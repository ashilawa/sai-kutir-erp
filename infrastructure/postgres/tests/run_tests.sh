#!/usr/bin/env bash
# Usage: PGHOST=... PGPORT=... ./run_tests.sh   (needs a superuser/owner "postgres" and migrated scratch DB "t")
set -euo pipefail
DB=${DB:-t}
OWNER=${OWNER:-postgres}
SID_A=$(psql -q -U "$OWNER" -d "$DB" -Atc "INSERT INTO societies (name) VALUES ('Test Society A') RETURNING id")
SID_B=$(psql -q -U "$OWNER" -d "$DB" -Atc "INSERT INTO societies (name) VALUES ('Test Society B') RETURNING id")
for s in $SID_A $SID_B; do psql -U "$OWNER" -d "$DB" -qAtc "SELECT seed_society_defaults($s, date '2026-04-01')" >/dev/null; done
psql -U society_app -d "$DB" -v sid_a="$SID_A" -v sid_b="$SID_B" -f "$(dirname "$0")/engine_test.sql"
