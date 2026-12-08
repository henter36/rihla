// Copied next to the isolated install by setup.sh; resolves the plugins from there.
import sonarjs from 'eslint-plugin-sonarjs';
import unicorn from 'eslint-plugin-unicorn';
import tsParser from '@typescript-eslint/parser';
import rihla from './rihla-rules.mjs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
// Recommended rules plus every SonarJS rule SonarCloud classifies as a bug.
const BUGS = ['reduce-initial-value', 'no-alphabetical-sort', 'no-array-delete', 'no-in-misuse', 'no-misleading-array-reverse', 'no-incorrect-string-concat', 'no-try-promise', 'no-for-in-iterable', 'void-use', 'argument-type', 'operation-returning-nan', 'no-associative-arrays', 'no-unthrown-error', 'no-ignored-return', 'non-existent-operator', 'no-same-argument-assert', 'no-inverted-boolean-check', 'no-misused-promises'];
const extra = Object.fromEntries(BUGS.filter(r => sonarjs.rules[r]).map(r => ['sonarjs/' + r, 'error']));
// SonarCloud also reports some reliability rules taken from unicorn (#370): S7723, S7727.
const UNICORN = {'unicorn/new-for-builtins': 'error', 'unicorn/no-array-callback-reference': 'error'};
// Advisory approximation of S2259 (#324), reported but never gating: see rihla-rules.mjs.
const ADVISORY = {'rihla/optional-then-direct': 'warn'};
export default [{files: ['**/*.mjs', '**/*.cjs', '**/*.js'], plugins: {sonarjs, unicorn, rihla}, languageOptions: {parser: tsParser, parserOptions: {project: join(here, 'tsconfig.json'), tsconfigRootDir: here, ecmaFeatures: {jsx: true}}}, rules: {...sonarjs.configs.recommended.rules, ...extra, ...UNICORN, ...ADVISORY}}];
