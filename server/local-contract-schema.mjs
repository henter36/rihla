// Validates contract examples against contracts/openapi.yaml schemas with the JSON Schema subset the
// contract uses: type, const, enum, required, properties, additionalProperties, items, contains,
// min/max (items, length, value), oneOf/anyOf/allOf, if/then, not, $ref and basic formats.
// No external validator is installed; an unsupported keyword fails loudly instead of passing.
import {isDeepStrictEqual} from 'node:util';
import {readFileSync} from 'node:fs';

const lines = readFileSync(new URL('../contracts/openapi.yaml', import.meta.url), 'utf8').split('\n');
export function contractSchema(name) {
  const prefix = '    ' + name + ': ';
  const line = lines.find(l => l.startsWith(prefix));
  if (!line) throw new Error('no schema ' + name);
  return JSON.parse(line.slice(prefix.length));
}

const KNOWN = new Set(['type', 'const', 'enum', 'required', 'properties', 'additionalProperties', 'items', 'contains',
  'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'minimum', 'maximum', 'oneOf', 'anyOf', 'allOf', 'if', 'then', 'not',
  '$ref', 'format', 'description', 'x-status', 'readOnly', 'title', 'pattern', 'default', 'examples']);
export function calendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}
// Date.parse alone rolls 30 February and hour 24 into another day instead of rejecting them.
export function calendarInstant(value) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    calendarDate(value.slice(0, 10)) && Number(value.slice(11, 13)) <= 23 && Number.isFinite(Date.parse(value));
}
const FORMATS = {
  date: calendarDate,
  'date-time': calendarInstant,
  uuid: v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
};
const typeOf = v => {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
};
const matchesType = (v, t) => t === typeOf(v) || (t === 'number' && typeof v === 'number');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function checkKeys(s, path) {
  for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(`unsupported keyword ${k} at ${path}`);
}
function checkObject(s, v, path, errors) {
  const declared = s.properties ?? {};
  for (const k of s.required ?? []) if (!Object.hasOwn(v, k)) errors.push(`${path}: missing ${k}`);
  for (const [k, sub] of Object.entries(declared)) if (Object.hasOwn(v, k)) walk(sub, v[k], `${path}.${k}`, errors);
  const extra = Object.keys(v).filter(k => !Object.hasOwn(declared, k));
  if (s.additionalProperties === false) extra.forEach(k => errors.push(`${path}: unexpected ${k}`));
  else if (typeof s.additionalProperties === 'object') extra.forEach(k => walk(s.additionalProperties, v[k], `${path}.${k}`, errors));
}
function hasDuplicates(values) {
  const scalars = new Set();
  const objects = [];
  for (const value of values) {
    if (value !== null && typeof value === 'object') {
      if (objects.some(previous => isDeepStrictEqual(previous, value))) return true;
      objects.push(value);
    } else {
      if (scalars.has(value)) return true;
      scalars.add(value);
    }
  }
  return false;
}
export function arrayConstraintErrors(s, v, path) {
  const errors = [];
  if (s.uniqueItems && hasDuplicates(v)) errors.push(path + ': duplicate items');
  if (s.minItems !== undefined && v.length < s.minItems) errors.push(`${path}: fewer than ${s.minItems}`);
  if (s.maxItems !== undefined && v.length > s.maxItems) errors.push(`${path}: more than ${s.maxItems}`);
  return errors;
}
function checkArray(s, v, path, errors) {
  errors.push(...arrayConstraintErrors(s, v, path));
  if (s.items) v.forEach((x, i) => walk(s.items, x, `${path}[${i}]`, errors));
  if (s.contains && !v.some(x => valid(s.contains, x))) errors.push(`${path}: contains failed`);
}
function checkString(s, v, path, errors) {
  if (s.minLength !== undefined && v.length < s.minLength) errors.push(`${path}: shorter than ${s.minLength}`);
  if (s.maxLength !== undefined && v.length > s.maxLength) errors.push(`${path}: longer than ${s.maxLength}`);
  if (s.format && FORMATS[s.format] && !FORMATS[s.format](v)) errors.push(`${path}: not ${s.format}`);
  if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) errors.push(`${path}: pattern`);
}
function checkNumber(s, v, path, errors) {
  if (s.minimum !== undefined && v < s.minimum) errors.push(`${path}: below ${s.minimum}`);
  if (s.maximum !== undefined && v > s.maximum) errors.push(`${path}: above ${s.maximum}`);
}
function checkScalar(s, v, path, errors) {
  if (typeof v === 'string') checkString(s, v, path, errors);
  if (typeof v === 'number') checkNumber(s, v, path, errors);
}
function checkCombinators(s, v, path, errors) {
  if (s.allOf) s.allOf.forEach((sub, i) => walk(sub, v, `${path}/allOf${i}`, errors));
  if (s.anyOf && !s.anyOf.some(sub => valid(sub, v))) errors.push(`${path}: anyOf failed`);
  if (s.oneOf && s.oneOf.filter(sub => valid(sub, v)).length !== 1) errors.push(`${path}: oneOf matched ${s.oneOf.filter(sub => valid(sub, v)).length}`);
  if (s.not && valid(s.not, v)) errors.push(`${path}: not failed`);
  if (s.if && valid(s.if, v) && s.then) walk(s.then, v, path, errors);
}
function walk(s, v, path, errors) {
  checkKeys(s, path);
  if (s.$ref) return walk(contractSchema(s.$ref.split('/').pop()), v, path, errors);
  if (s.type !== undefined && ![s.type].flat().some(t => matchesType(v, t))) return errors.push(`${path}: type ${typeOf(v)}`);
  if ('const' in s && !same(s.const, v)) errors.push(`${path}: not const`);
  if (s.enum && !s.enum.some(e => same(e, v))) errors.push(`${path}: not in enum`);
  if (typeOf(v) === 'object') checkObject(s, v, path, errors);
  if (Array.isArray(v)) checkArray(s, v, path, errors);
  checkScalar(s, v, path, errors);
  checkCombinators(s, v, path, errors);
  return errors;
}
function valid(s, v) { return walk(s, v, '', []).length === 0; }

// Returns the list of errors (empty when the value matches the named schema).
export function validateAgainst(name, value) {
  return walk({$ref: '#/components/schemas/' + name}, value, name, []);
}
