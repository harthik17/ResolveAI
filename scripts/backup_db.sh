#!/usr/bin/env bash
set -euo pipefail

# Usage: DATABASE_URL=postgresql://... ./scripts/backup_db.sh [output_dir]
OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
OUT_FILE="${OUT_DIR}/resolveai_${STAMP}.sql.gz"

: "${DATABASE_URL:?Set DATABASE_URL environment variable}"

echo "Backing up PostgreSQL to ${OUT_FILE} ..."
pg_dump "$DATABASE_URL" --no-owner --no-privileges | gzip > "$OUT_FILE"
echo "Backup complete: ${OUT_FILE}"
