#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ $# -ne 1 || ! -f "$1" || ! -f "$1.sha256" ]]; then echo 'Usage: bash scripts/verify-backup.sh /path/to/file.bundle' >&2; exit 1; fi
FILE="$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")"
read -r EXPECTED REST < "$FILE.sha256"
if [[ ! "$EXPECTED" =~ ^[0-9a-fA-F]{64}$ ]]; then echo 'Invalid checksum' >&2; exit 1; fi
if command -v sha256sum >/dev/null; then ACTUAL="$(sha256sum "$FILE" | awk '{print $1}')"; else ACTUAL="$(shasum -a 256 "$FILE" | awk '{print $1}')"; fi
if [[ "$ACTUAL" != "$EXPECTED" ]]; then echo 'Checksum mismatch' >&2; exit 1; fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone --quiet --mirror -- "$FILE" "$TMP/restore.git"
git -C "$TMP/restore.git" fsck --full
# Compare all named refs, excluding the bundle's optional HEAD pseudo-ref.
git bundle list-heads "$FILE" | awk '$2 ~ /^refs\// { print $1 " " $2 }' | LC_ALL=C sort > "$TMP/expected"
git -C "$TMP/restore.git" show-ref | LC_ALL=C sort > "$TMP/restored"
test -s "$TMP/expected"
diff -u "$TMP/expected" "$TMP/restored"
echo "Verified SHA-256, Git object integrity, and $(wc -l < "$TMP/restored" | tr -d ' ') restored refs."
