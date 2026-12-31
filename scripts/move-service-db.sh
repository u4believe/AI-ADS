#!/usr/bin/env bash
# Moves one service's schema (billing, media, connections or learning) from the shared database server to a database of its
# own, e.g. a new Supabase project, then compares row counts table by table.
#
#   SOURCE_URL=<shared database address> TARGET_URL=<the new database address> scripts/move-service-db.sh billing
#
# Before running: stop that service (and, in one-process mode, the worker and web app) so nothing writes during the
# copy, and take a backup. After: set <SERVICE>_DATABASE_URL to TARGET_URL on Railway, start the service, check
# /admin/sli, and keep the old schema for a week before dropping it on the shared server.
# Needs pg_dump and psql 17 or newer (or Docker: it falls back to the postgres:17 image).
set -euo pipefail
svc="${1:-}"
case "$svc" in billing|media|connections|learning) ;; *) echo "Usage: SOURCE_URL=… TARGET_URL=… $0 billing|media|connections|learning" >&2; exit 2;; esac
: "${SOURCE_URL:?Set SOURCE_URL to the shared database address}"
: "${TARGET_URL:?Set TARGET_URL to the new database address}"
if [ "$SOURCE_URL" = "$TARGET_URL" ]; then echo "SOURCE_URL and TARGET_URL are the same database." >&2; exit 2; fi

# "uselibpqcompat" is for the app's own driver; the Postgres tools refuse an address that has it.
clean() { printf '%s' "$1" | sed -E 's/([?&])uselibpqcompat=[^&]*&?/\1/; s/[?&]$//'; }
SOURCE_URL=$(clean "$SOURCE_URL"); TARGET_URL=$(clean "$TARGET_URL")
# The tools on this computer are used only when they are new enough: an older pg_dump refuses a newer server.
new_enough() { command -v "$1" >/dev/null 2>&1 && [ "$("$1" --version | grep -oE '[0-9]+' | head -1)" -ge 17 ]; }
pg() { if new_enough "$1"; then "$@"; else local t="$1"; shift; docker run --rm -i --network host postgres:17 "$t" "$@"; fi; }

exists=$(pg psql "$TARGET_URL" -tAc "SELECT 1 FROM information_schema.schemata WHERE schema_name = '$svc'")
if [ -n "$exists" ]; then
  tables=$(pg psql "$TARGET_URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = '$svc'")
  if [ "$tables" != "0" ]; then echo "The new database already has a '$svc' schema with $tables tables. Nothing was copied." >&2; exit 1; fi
fi

echo "Copying schema '$svc'…"
pg pg_dump "$SOURCE_URL" --schema="$svc" --no-owner --no-privileges --format=plain | pg psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q

echo "Comparing row counts:"
diff=0
for t in $(pg psql "$SOURCE_URL" -tAc "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = '$svc' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY 1"); do
  a=$(pg psql "$SOURCE_URL" -tAc "SELECT count(*) FROM \"$svc\".\"$t\"")
  b=$(pg psql "$TARGET_URL" -tAc "SELECT count(*) FROM \"$svc\".\"$t\"")
  printf '  %-28s %10s %10s %s\n' "$t" "$a" "$b" "$([ "$a" = "$b" ] && echo ok || echo DIFFERENT)"
  [ "$a" = "$b" ] || diff=1
done
if [ "$svc" = billing ]; then
  bal=$(pg psql "$TARGET_URL" -tAc "SELECT COALESCE(SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END), 0) FROM billing.ledger_entries")
  echo "  ledger balance on the new database: $bal (must be 0)"
  [ "$bal" = "0" ] || diff=1
fi
[ "$diff" = 0 ] && echo "All rows copied. Next: set ${svc^^}_DATABASE_URL to the new address and start the service." || { echo "Counts differ: do not switch over." >&2; exit 1; }
