#!/usr/bin/env bash
set -euo pipefail
umask 077
ROOT="$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"
OUT="${1:-$HOME/RIHLA-backups}"
if [[ -n "$(git -C "$ROOT" status --porcelain)" ]]; then
  echo 'Uncommitted changes are not included. Commit reviewed changes first.' >&2
  exit 1
fi
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
ROOT="$(cd "$ROOT" && pwd -P)"
case "$OUT/" in "$ROOT/"*) echo 'Backup directory must be outside the repository' >&2; exit 1;; esac
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT/rihla-$STAMP.bundle"
if [[ -e "$FILE" || -e "$FILE.sha256" ]]; then echo 'Backup exists' >&2; exit 1; fi
TMP="$(mktemp -d "$OUT/.rihla-backup.XXXXXXXX")"
trap 'rm -rf "$TMP"' EXIT
# Bundle includes local and fetched remote refs; no working files or databases.
git -C "$ROOT" bundle create "$TMP/$(basename "$FILE")" --all
git -C "$ROOT" bundle verify "$TMP/$(basename "$FILE")"
(cd "$TMP"; if command -v sha256sum >/dev/null; then sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256"; else shasum -a 256 "$(basename "$FILE")" > "$(basename "$FILE").sha256"; fi)
# Hard links fail rather than replace a concurrently created destination.
ln "$TMP/$(basename "$FILE")" "$FILE"
ln "$TMP/$(basename "$FILE").sha256" "$FILE.sha256"
echo "Backup: $FILE"
