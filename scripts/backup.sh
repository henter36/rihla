#!/usr/bin/env bash
set -euo pipefail
ROOT="$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"
OUT="${1:-$HOME/RIHLA-backups}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT/rihla-$STAMP.bundle"
if [[ -n "$(git -C "$ROOT" status --porcelain)" ]]; then
  echo 'Uncommitted changes are not included. Commit reviewed changes first.' >&2
  exit 1
fi
if [[ -e "$FILE" ]]; then echo 'Backup exists' >&2; exit 1; fi
git -C "$ROOT" bundle create "$FILE" --all
git -C "$ROOT" bundle verify "$FILE"
(cd "$OUT"; if command -v sha256sum >/dev/null; then sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256"; else shasum -a 256 "$(basename "$FILE")" > "$(basename "$FILE").sha256"; fi)
echo "Backup: $FILE"
