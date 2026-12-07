// Unified admin console (issue #75). Same-origin only; token kept in memory.
import {sectionsFor, rolesText, reviewQueue, metricCards, alertRows, qualityCards, auditRows, validItineraryId} from './console-model.mjs';

const $ = id => document.getElementById(id);
const state = {token: '', library: null, support: null, epoch: 0};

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

const ALLOWED = /^\/(?:library\/(?:me|drafts)|support\/(?:me|cases)|admin\/metrics|admin\/generation-quality\?range=7d|admin\/itineraries\/[0-9a-f-]{36}\/audit)$/;
async function api(path) {
  if (!ALLOWED.test(path) || !state.token) throw new Error('طلب غير صالح');
  const res = await fetch(path, {headers: {Authorization: 'Bearer ' + state.token}, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'});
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
    const [drafts, cases, metrics, quality] = await Promise.all([
      libRoles.length ? optional('/library/drafts') : null,
      (state.support?.roles ?? []).includes('support_dispatch') ? optional('/support/cases') : null,
      optional('/admin/metrics'),
      optional('/admin/generation-quality?range=7d'),
    ]);
    if (epoch !== state.epoch) return;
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
  Object.assign(state, {token: '', library: null, support: null});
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
    const [library, support] = await Promise.all([optional('/library/me'), optional('/support/me')]);
    const staff = r => (r?.roles ?? []).some(x => x.startsWith('library') || x.startsWith('evidence') || x.startsWith('image') || x.startsWith('support'));
    if (!staff(library) && !staff(support)) {
      logout('هذا الرمز لا يملك صلاحيات إدارية.');
      return;
    }
    Object.assign(state, {library: staff(library) ? library : null, support: staff(support) ? support : null});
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
