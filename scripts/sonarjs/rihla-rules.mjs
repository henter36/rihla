// Advisory approximation of SonarCloud S2259 ("properties of null/undefined should not be accessed"),
// which eslint-plugin-sonarjs does not include and which failed SonarCloud on #394 and #402.
// Two shapes, both seen in this repo:
//   a?.id === b.id && use(a.label)          // a?.id equal to a non-literal does not prove a exists
//   …x?.kind…;  if (x !== null && x.kind)   // x may still be undefined; !== null is half a guard
// Advisory only (#324 review): reported, never blocking, so a false positive cannot stop a merge.
const isId = (n, name) => n?.type === 'Identifier' && (name === undefined || n.name === name);
const nullish = n => (n?.type === 'Literal' && n.value === null) || isId(n, 'undefined');
const literal = n => n?.type === 'Literal' && n.value !== null || n?.type === 'TemplateLiteral' && n.expressions.length === 0;
// x?.a.b… → the identifier x when the chain starts with an optional read on it.
function optionalBase(n) {
  let m = n?.type === 'ChainExpression' ? n.expression : n;
  while (m?.type === 'MemberExpression' || m?.type === 'CallExpression') {
    const inner = m.type === 'MemberExpression' ? m.object : m.callee;
    if (m.type === 'MemberExpression' && m.optional && isId(inner)) return inner.name;
    m = inner;
  }
  return null;
}
// Names this && operand proves non-null when it is true; partial: only one of null/undefined excluded.
const EQ = new Set(['===', '==']), NE = new Set(['!==', '!=']);
function compareSide(op, a, b, full, partial) {
  if (isId(a) && nullish(b)) {
    if (op === '!=') full.add(a.name);
    if (op === '!==') partial.add(a.name);
  }
  const base = optionalBase(a);
  if (base && ((EQ.has(op) && literal(b)) || (NE.has(op) && nullish(b)))) full.add(base);
  if (a?.type === 'UnaryExpression' && a.operator === 'typeof' && EQ.has(op) && literal(b) && b.value !== 'undefined') {
    if (isId(a.argument)) full.add(a.argument.name);
    const ab = optionalBase(a.argument);
    if (ab) full.add(ab);
  }
}
// Built-in checks whose true result proves the argument is a value: Array.isArray, Number.is*,
// and ['a', 'b'].includes(x?.k) (true only when x?.k is one of the literals).
function callProves(t, full) {
  const c = t.type === 'CallExpression' && t.callee?.type === 'MemberExpression' ? t.callee : null;
  if (!c) return;
  const typed = (isId(c.object, 'Array') && c.property?.name === 'isArray') || (isId(c.object, 'Number') && ['isFinite', 'isInteger', 'isSafeInteger'].includes(c.property?.name));
  const listed = c.property?.name === 'includes' && c.object?.type === 'ArrayExpression' && c.object.elements.length > 0 && c.object.elements.every(e => literal(e));
  if (!typed && !listed) return;
  const a = t.arguments[0];
  if (typed && isId(a)) full.add(a.name);
  const ab = optionalBase(a);
  if (ab) full.add(ab);
}
function proves(t) {
  // !!x?.a is the same truthy test as x?.a.
  if (t?.type === 'UnaryExpression' && t.operator === '!' && t.argument?.type === 'UnaryExpression' && t.argument.operator === '!') return proves(t.argument.argument);
  const full = new Set(), partial = new Set();
  if (!t || (t.type === 'UnaryExpression' && t.operator === '!')) return {full, partial};
  if (isId(t)) full.add(t.name);
  const ob = optionalBase(t);
  if (ob) full.add(ob); // x?.a used as a truthy test
  if (t.type === 'BinaryExpression') {
    compareSide(t.operator, t.left, t.right, full, partial);
    compareSide(t.operator, t.right, t.left, full, partial);
    if (t.operator === 'instanceof' && isId(t.left)) full.add(t.left.name);
  }
  callProves(t, full);
  return {full, partial};
}
function operands(n, out = []) {
  if (n?.type === 'LogicalExpression' && n.operator === '&&') { operands(n.left, out); operands(n.right, out); } else out.push(n);
  return out;
}
// Visit an operand's subtree without entering nested functions.
function walk(n, visit) {
  if (!n || typeof n.type !== 'string') return;
  if (/Function/.test(n.type)) return;
  visit(n);
  for (const k of Object.keys(n)) {
    if (k === 'parent') continue;
    const v = n[k];
    if (Array.isArray(v)) v.forEach(c => walk(c, visit));
    else if (v && typeof v.type === 'string') walk(v, visit);
  }
}
function fnOf(n) {
  let p = n.parent;
  while (p && !/Function/.test(p.type) && p.type !== 'Program') {
    p = p.parent;
  }
  return p;
}

export const optionalThenDirect = {
  meta: {type: 'problem', docs: {description: 'Advisory S2259: a value read with ?. is later read without a full guard.'}, schema: [],
    messages: {read: '«{{name}}» قد يكون null/undefined هنا ({{why}})؛ SonarCloud قد يعدّه S2259. استخدم {{name}}?. أو تحققًا كاملًا مثل {{name}} != null.'}},
  create(context) {
    const earlier = new Map(); // fn → Map(name → first position of x?.)
    const seen = [];
    return {
      MemberExpression(node) {
        if (node.optional && isId(node.object)) {
          const fn = fnOf(node);
          if (!earlier.has(fn)) earlier.set(fn, new Map());
          const m = earlier.get(fn);
          if (!m.has(node.object.name) || m.get(node.object.name) > node.range[0]) m.set(node.object.name, node.range[0]);
        }
      },
      LogicalExpression(node) {
        if (node.operator !== '&&' || (node.parent?.type === 'LogicalExpression' && node.parent.operator === '&&')) return;
        seen.push(node);
      },
      'Program:exit'() {
        const reported = new Set();
        const report = (n, name, why) => {
          if (reported.has(n.range[0])) return;
          reported.add(n.range[0]);
          context.report({node: n, messageId: 'read', data: {name, why}});
        };
        for (const chain of seen) {
          const fn = fnOf(chain), before = earlier.get(fn) ?? new Map();
          const maybe = new Set(), full = new Set(), partial = new Set();
          for (const op of operands(chain)) {
            walk(op, n => {
              if (n.type !== 'MemberExpression' || n.optional || !isId(n.object)) return;
              const x = n.object.name;
              if (full.has(x)) return;
              if (maybe.has(x)) report(n, x, 'قُرئ بـ ?. في الشرط نفسه دون أن يثبت وجوده');
              else if (partial.has(x) && (before.get(x) ?? Infinity) < chain.range[0]) report(n, x, 'تحقق من null وحدها بعد قراءة سابقة بـ ?.');
            });
            const p = proves(op);
            walk(op, n => { const b = n.type === 'MemberExpression' && n.optional && isId(n.object) ? n.object.name : null; if (b && !p.full.has(b) && !full.has(b)) maybe.add(b); });
            for (const x of p.full) { full.add(x); maybe.delete(x); }
            for (const x of p.partial) partial.add(x);
          }
        }
      },
    };
  },
};
export default {rules: {'optional-then-direct': optionalThenDirect}};
