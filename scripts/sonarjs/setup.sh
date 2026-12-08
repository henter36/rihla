#!/usr/bin/env bash
# Local SonarJS rules for CI (branch feedback and verify on pull requests). One copy of the
# install and the config, so both checks apply exactly the same rules. Not a project dependency.
#   bash scripts/sonarjs/setup.sh <dir> <workspace>
# Writes <dir>/eslint.config.mjs and <dir>/tsconfig.json; prints the ESLint CLI path.
set -euo pipefail
dir="$1"; ws="$2"
mkdir -p "$dir"
npm --prefix "$dir" install --ignore-scripts --no-save --no-audit --no-fund \
  eslint@9 eslint-plugin-sonarjs@3 eslint-plugin-unicorn@60 typescript@5 @typescript-eslint/parser@8 >/dev/null
# Type-aware parsing (allowJs) so SonarJS rules that need types run too,
# e.g. S6959 reduce-initial-value, which failed SonarCloud on #103.
cat > "$dir/tsconfig.json" <<CFG
{"compilerOptions":{"allowJs":true,"checkJs":false,"noEmit":true,"module":"nodenext","moduleResolution":"nodenext","target":"es2022","skipLibCheck":true,"types":[]},"include":["$ws/**/*.mjs","$ws/**/*.cjs","$ws/**/*.js"],"exclude":["$ws/**/node_modules/**","$ws/core/dist/**"]}
CFG
cp "$(dirname "$0")/eslint.config.mjs" "$dir/eslint.config.mjs"
cp "$(dirname "$0")/rihla-rules.mjs" "$dir/rihla-rules.mjs"
# The advisory S2259 rule must still find the #394/#402 shapes; a regression warns, never blocks.
node "$(dirname "$0")/check-rihla-rules.mjs" "$dir" >&2 || echo "::warning::advisory S2259 rule self-check failed" >&2
cli="$dir/node_modules/eslint/bin/eslint.js"
[[ -f "$cli" ]] || { echo "::error::ESLint CLI missing after install: $cli" >&2; exit 1; }
echo "$cli"
