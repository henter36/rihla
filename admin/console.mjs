// Unified admin console (issue #75). Same-origin only; token kept in memory.
import {sectionsFor, rolesText, reviewQueue, metricCards, alertRows, qualityCards, auditRows, validItineraryId, aiTaskCards, aiUpdate, aiUpdateError, aiHistoryRows, effortsFor, EFFORT_LABEL, TOOL_LABEL, DEPTH_LABEL} from './console-model.mjs';

const $ = id => document.getElementById(id);
const state = {token: '', library: null, support: null, ai: null, epoch: 0};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') {
      node.className = v;
    } else {
      node.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (child != null) node.append(child);
  }
  return node;
}

function note(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', error);
}

const ALLOWED_PATHS = [
  /^\/library\/(?:me|drafts)$/,
  /^\/support\/(?:me|cases)$/,
  /^\/admin\/(?:metrics|generation-quality\?range=7d)$/,
  /^\/admin\/itineraries\/[0-9a-f-]{36}\/audit$/,
  /^\/admin\/ai-tasks(?:\/[a-z_]{1,40}(?:\/history)?)?$/,
];
const ALLOWED = {test: path => ALLOWED_PATHS.some(re => re.test(path))};
// Only the AI-task update writes; every other call reads.
const WRITE = /^\/admin\/ai-tasks\/[a-z_]{1,40}$/;
async function api(path, {method = 'GET', body} = {}) {
  if (!ALLOWED.test(path) || !state.token || (method !== 'GET' && !(method === 'PUT' && WRITE.test(path)))) throw new Error('طلب غير صالح');
  const headers = {Authorization: 'Bearer ' + state.token, ...(body ? {'Content-Type': 'application/json'} : {})};
  const res = await fetch(path, {method, headers, ...(body ? {body: JSON.stringify(body)} : {}), cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'});
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), {status: res.status});
  return data;
}
// A backend that is not served on this origin, or a role the staff member lacks, is simply absent.
const optional = path => api(path).catch(e => {
  if ([401, 403, 404, 405].includes(e.status)) return null;
  throw e;
});

function renderSections() {
  const list = $('sections');
  list.replaceChildren();
  for (const s of sectionsFor(state)) {
    const item = s.href ? el('a', {href: s.href}, s.label) : el('button', {type: 'button'}, s.label);
    if (s.id === 'overview') item.setAttribute('aria-current', 'page');
    if (s.id === 'queue') item.addEventListener('click', () => $('queue-title').scrollIntoView({behavior: 'smooth'}));
    if (s.id === 'ai') item.addEventListener('click', () => $('ai-title').scrollIntoView({behavior: 'smooth'}));
    list.append(el('li', {}, item));
  }
  $('who').hidden = false;
  $('who').replaceChildren(el('div', {}, 'متصل'), el('div', {class: 'muted'}, rolesText(state)));
}

function renderMetrics(metrics) {
  $('metrics').replaceChildren(...metricCards(metrics).map(c => el('div', {class: 'metric'},
    el('div', {class: 'label'}, c.label),
    el('div', {class: c.measured ? 'value' : 'value unmeasured'}, c.value),
    c.target ? el('div', {class: 'label'}, c.target) : null)));
}

function renderAlerts(metrics) {
  const rows = alertRows(metrics);
  $('alerts').replaceChildren(...(rows.length ? rows.map(a => el('div', {class: 'alert ' + a.tone}, a.text))
    : [el('p', {class: 'muted'}, metrics ? 'لا تنبيهات حالية.' : 'التنبيهات تظهر بعد تفعيل مؤشرات الإدارة في الخادم.')]));
}

// #300: operational checks of trip drafts, for staff only.
function renderQuality(quality) {
  $('quality').hidden = !quality;
  $('quality-cards').replaceChildren(...qualityCards(quality).map(c => el('div', {class: 'metric'},
    el('div', {class: 'label'}, c.label), el('div', {class: 'value'}, c.value), c.sub ? el('div', {class: 'label'}, c.sub) : null)));
}

async function checkAudit(event) {
  event.preventDefault();
  const id = $('audit-id').value.trim().toLowerCase();
  $('audit').replaceChildren();
  if (!validItineraryId(id)) {
    note('audit-note', 'رقم المسودة غير صالح.', true);
    return;
  }
  note('audit-note', 'جارٍ الفحص…');
  try {
    const audit = await api(`/admin/itineraries/${id}/audit`);
    $('audit').replaceChildren(...auditRows(audit).flatMap(r => [el('dt', {}, r.label), el('dd', r.warn ? {class: 'warn'} : {}, r.value)]));
    note('audit-note', '');
  } catch (e) {
    note('audit-note', e.status === 404 ? 'لا مسودة بهذا الرقم، أو انتهت صلاحيتها.' : 'تعذر الفحص الآن.', true);
  }
}

// #529: AI task settings. Shown only when the server answers /admin/ai-tasks for this staff member.
function field(label, input) {
  return el('label', {}, label, input);
}
function select(name, options, value) {
  const s = el('select', {name});
  for (const [v, text] of options) {
    const o = el('option', {value: v}, text);
    if (v === value) o.selected = true;
    s.append(o);
  }
  return s;
}
function numberInput(name, value, max) {
  return el('input', {name, type: 'number', inputmode: 'numeric', min: '0', max: String(max), step: '1', value: String(value ?? 0), dir: 'ltr'});
}
function editForm(task) {
  const s = task.settings, models = state.ai.models;
  const modelOf = id => models.find(m => m.id === id);
  const effort = select('reasoningEffort', effortsFor(models, s.model).map(e => [e, EFFORT_LABEL[e]]), s.reasoningEffort ?? '');
  const model = select('model', models.map(m => [m.id, m.label]), s.model);
  model.addEventListener('change', () => {
    const keep = effort.value;
    effort.replaceChildren(...effortsFor(models, model.value).map(e => el('option', {value: e}, EFFORT_LABEL[e])));
    effort.value = [...effort.options].some(o => o.value === keep) ? keep : (effort.options[0]?.value ?? '');
  });
  const tools = el('fieldset', {class: 'tools'}, el('legend', {}, 'الأدوات'));
  const renderTools = id => {
    const keep = new Set([...tools.querySelectorAll('input:checked')].map(i => i.value));
    const first = !tools.querySelector('input');
    tools.replaceChildren(tools.firstChild, ...(modelOf(id)?.tools ?? []).map(t => {
      const box = el('input', {type: 'checkbox', name: 'tools', value: t});
      box.checked = first ? s.tools.includes(t) : keep.has(t);
      return el('label', {class: 'row'}, box, TOOL_LABEL[t] ?? t);
    }));
  };
  renderTools(s.model);
  const depth = select('searchContextSize', [['', '— (بلا بحث ويب)'], ...Object.entries(DEPTH_LABEL)], s.searchContextSize ?? '');
  const fallback = select('fallbackModel', [['', 'بلا احتياطي'], ...models.map(m => [m.id, m.label])], s.fallbackModel ?? '');
  model.addEventListener('change', () => renderTools(model.value));
  const reference = el('input', {name: 'costReferenceUsd', type: 'text', inputmode: 'decimal', dir: 'ltr', value: s.costReferenceUsd == null ? '' : String(s.costReferenceUsd), placeholder: 'فارغ = لا مرجع'});
  const enabled = el('input', {name: 'enabled', type: 'checkbox'});
  enabled.checked = s.enabled;
  const guidance = el('textarea', {name: 'guidance', maxlength: '20000'});
  guidance.value = s.guidance;
  const form = el('form', {},
    field('النموذج', model), field('مستوى التفكير', effort),
    field('عمليات البحث', numberInput('maxToolCalls', s.maxToolCalls, task.hardLimits.maxToolCalls)),
    field('حد الرد (رموز)', numberInput('maxOutputTokens', s.maxOutputTokens, task.hardLimits.maxOutputTokens)),
    s.perDay ? field('بحث إضافي لكل يوم', numberInput('perDayToolCalls', s.perDay.toolCalls, 100)) : null,
    s.perDay ? field('رموز إضافية لكل يوم', numberInput('perDayOutputTokens', s.perDay.outputTokens, 200000)) : null,
    tools, field('عمق البحث', depth), field('النموذج الاحتياطي', fallback),
    field('المهلة (ثوانٍ)', numberInput('timeoutSeconds', s.timeoutSeconds, task.hardLimits.maxTimeoutSeconds)),
    field('مرجع التكلفة للتشغيل ($) — للتنبيه فقط', reference),
    el('label', {class: 'row'}, enabled, 'مفعّلة'),
    field('التوجيه', guidance),
    field('سبب التعديل (مطلوب)', el('input', {name: 'reason', type: 'text', maxlength: '500', required: ''})),
    el('div', {class: 'row'}, el('button', {type: 'submit'}, 'احفظ مراجعة جديدة')),
    el('p', {class: 'muted', role: 'status', 'aria-live': 'polite'}));
  form.addEventListener('submit', e => {
    e.preventDefault();
    saveTask(task, form).catch(() => { form.lastElementChild.textContent = aiUpdateError(0); });
  });
  return el('details', {}, el('summary', {}, 'تعديل'), form);
}
async function saveTask(task, form) {
  const data = new FormData(form);
  const values = Object.fromEntries(data);
  values.tools = data.getAll('tools');
  values.enabled = form.elements.enabled.checked;
  const {errors, body} = aiUpdate(task, state.ai.models, values);
  const status = form.lastElementChild;
  status.classList.toggle('error', errors.length > 0);
  if (errors.length) { status.textContent = errors.join(' '); return; }
  status.textContent = 'جارٍ الحفظ…';
  try {
    await api(`/admin/ai-tasks/${task.task}`, {method: 'PUT', body});
    note('ai-note', `حُفظت مراجعة جديدة لـ«${task.label}». تسري على التشغيلات الجديدة.`);
    await refresh();
  } catch (e) {
    status.classList.add('error');
    status.textContent = aiUpdateError(e.status);
  }
}
async function showHistory(task, box) {
  box.replaceChildren(el('p', {class: 'muted'}, 'جارٍ التحميل…'));
  try {
    const rows = aiHistoryRows(await api(`/admin/ai-tasks/${task}/history`), Date.now());
    box.replaceChildren(el('div', {class: 'table-wrap'}, el('table', {},
      el('thead', {}, el('tr', {}, ...['المراجعة', 'متى', 'من', 'السبب', 'التغييرات', 'التشغيلات'].map(h => el('th', {scope: 'col'}, h)))),
      el('tbody', {}, ...rows.map(r => el('tr', {}, ...[String(r.revision), r.when, r.by, r.reason, r.changes, r.runs].map(c => el('td', {}, c))))))));
  } catch {
    box.replaceChildren(el('p', {class: 'error'}, 'تعذر تحميل السجل.'));
  }
}
function renderAi(ai) {
  state.ai = ai?.tasks ? ai : null;
  $('ai').hidden = !state.ai;
  if (!state.ai) return;
  const byTask = new Map(state.ai.tasks.map(t => [t.task, t]));
  $('ai-tasks').replaceChildren(...aiTaskCards(state.ai, {days: 7, now: Date.now()}).map(c => {
    const history = el('div');
    const historyButton = el('button', {type: 'button', class: 'quiet'}, 'السجل');
    historyButton.addEventListener('click', () => { showHistory(c.task, history).catch(() => null); });
    return el('article', {class: 'ai-task'},
      el('h3', {}, c.label, ' ', el('span', {class: c.enabled ? 'muted' : 'off'}, c.enabled ? `· المراجعة ${c.revision}` : '· موقوفة')),
      el('p', {class: 'muted'}, c.purpose),
      c.missingModel ? el('p', {class: 'error'}, 'النموذج المحفوظ غير موجود في كتالوج الخادم.') : null,
      c.missingFallback ? el('p', {class: 'error'}, 'النموذج الاحتياطي المحفوظ غير موجود في كتالوج الخادم.') : null,
      c.costWarning ? el('p', {class: 'warn'}, c.costWarning) : null,
      el('dl', {}, ...c.rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      el('details', {class: 'fixed'}, el('summary', {}, 'الجزء الثابت من المطالبة'),
        el('pre', {dir: 'auto'}, c.fixed.text), el('p', {class: 'muted', dir: 'ltr'}, `sha256 ${c.fixed.fingerprint}`)),
      state.ai.canEdit ? editForm(byTask.get(c.task)) : null,
      el('div', {class: 'row'}, historyButton), history);
  }));
}

function renderQueue(rows) {
  $('queue').replaceChildren(...rows.map(r => el('tr', {},
    el('td', {}, el('strong', {}, r.title), el('span', {class: 'sub'}, r.detail), r.blocked ? el('span', {class: 'tag'}, r.blocked) : null),
    el('td', {}, r.area), el('td', {}, r.who), el('td', {}, r.when ?? '—'),
    el('td', {}, el('a', {class: 'action', href: r.href}, 'راجع')))));
  $('queue-count').textContent = rows.length ? String(rows.length) : '';
  $('queue-empty').hidden = rows.length > 0;
}

async function refresh() {
  const epoch = ++state.epoch;
  note('notice', 'جارٍ التحديث…');
  try {
    const libRoles = state.library?.roles ?? [];
    const [drafts, cases, metrics, quality, ai] = await Promise.all([
      libRoles.length ? optional('/library/drafts') : null,
      (state.support?.roles ?? []).includes('support_dispatch') ? optional('/support/cases') : null,
      optional('/admin/metrics'),
      optional('/admin/generation-quality?range=7d'),
      optional('/admin/ai-tasks'),
    ]);
    if (epoch !== state.epoch) return;
    renderAi(ai);
    renderSections();
    renderMetrics(metrics);
    renderQuality(quality);
    renderAlerts(metrics);
    renderQueue(reviewQueue({drafts, cases, me: state.library?.id ?? state.support?.id, now: Date.now()}));
    $('subtitle').textContent = 'آخر تحديث الآن';
    note('notice', '');
  } catch {
    if (epoch === state.epoch) note('notice', 'تعذر تحميل البيانات. حاول التحديث.', true);
  }
}

function logout(message = '') {
  state.epoch++;
  Object.assign(state, {token: '', library: null, support: null, ai: null});
  $('token').value = '';
  $('workspace').hidden = true;
  $('login').hidden = false;
  $('who').hidden = true;
  $('sections').replaceChildren();
  note('login-note', message);
}

async function login() {
  const value = $('token').value.trim();
  if (!/^[a-f0-9]{64}$/.test(value)) {
    note('login-note', 'رمز الجلسة غير صالح', true);
    return;
  }
  state.token = value;
  note('login-note', 'جارٍ التحقق…');
  try {
    const [library, support, ai] = await Promise.all([optional('/library/me'), optional('/support/me'), optional('/admin/ai-tasks')]);
    const staff = r => (r?.roles ?? []).some(x => x.startsWith('library') || x.startsWith('evidence') || x.startsWith('image') || x.startsWith('support'));
    if (!staff(library) && !staff(support) && !ai?.tasks) {
      logout('هذا الرمز لا يملك صلاحيات إدارية.');
      return;
    }
    Object.assign(state, {library: staff(library) ? library : null, support: staff(support) ? support : null, ai: ai?.tasks ? ai : null});
    $('token').value = '';
    $('login').hidden = true;
    $('workspace').hidden = false;
    renderSections();
    await refresh();
  } catch {
    logout('تعذر الاتصال بالخادم.');
  }
}

// Listeners stay synchronous; async work is started explicitly and its errors handled.
$('login-form').addEventListener('submit', e => {
  e.preventDefault();
  login().catch(() => logout('تعذر الاتصال بالخادم.'));
});
$('refresh').addEventListener('click', () => {
  refresh().catch(() => note('notice', 'تعذر تحميل البيانات. حاول التحديث.', true));
});
$('logout').addEventListener('click', () => logout('تم الخروج.'));
$('audit-form').addEventListener('submit', checkAudit);
