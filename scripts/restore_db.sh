#!/usr/bin/env bash
set -euo pipefail

# Usage: DATABASE_URL=postgresql://... ./scripts/restore_db.sh backups/resolveai_YYYYMMDD_HHMMSS.sql.gz
ARCHIVE="${1:?Provide path to .sql.gz backup file}"
: "${DATABASE_URL:?Set DATABASE_URL environment variable}"

if [ ! -f "$ARCHIVE" ]; then
  echo "Backup file not found: $ARCHIVE" >&2
  exit 1
fi

echo "Restoring PostgreSQL from ${ARCHIVE} ..."
gunzip -c "$ARCHIVE" | psql "$DATABASE_URL"
echo "Restore complete."
