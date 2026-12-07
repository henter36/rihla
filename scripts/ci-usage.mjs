#!/usr/bin/env node
// Actions use per workflow in a time window: runs, and minutes with each job rounded up to a whole
// minute, over all attempts (re-runs included). An estimate of billing, not the invoice: compare
// two windows measured the same way before claiming a saving.
//   GH_TOKEN=… node scripts/ci-usage.mjs --repo owner/name --since <ISO> --until <ISO>
export const billedMinutes = jobs => jobs.reduce((sum, j) => {
  const a = Date.parse(j.started_at), b = Date.parse(j.completed_at);
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? sum + Math.ceil((b - a) / 60000) : sum;
}, 0);

export function summarize(rows) {
  const by = {};
  for (const r of rows) {
    const w = (by[r.workflow] ??= {runs: 0, skipped: 0, minutes: 0});
    w.runs++; w.minutes += r.minutes;
    if (r.skippedEarly) w.skipped++;
  }
  const total = Object.values(by).reduce((a, w) => ({runs: a.runs + w.runs, minutes: a.minutes + w.minutes}), {runs: 0, minutes: 0});
  return {byWorkflow: by, total};
}

const API = 'https://api.github.com';
async function get(fetcher, token, segments, query = '') {
  const u = new URL(`/${segments.map(x => encodeURIComponent(String(x))).join('/')}${query}`, API);
  if (u.origin !== API) throw new Error('unexpected API origin');
  const r = await fetcher(u.href, {headers: {Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json'}});
  if (!r.ok) throw new Error(`HTTP ${r.status} on ${u.pathname}`);
  return r.json();
}

export async function usage({repo, since, until, token, fetcher = fetch}) {
  const [owner, name] = String(repo).split('/');
  const created = encodeURIComponent(`${since}..${until}`);
  const range = `?per_page=100&created=${created}`;
  const row = async run => {
    const jobs = (await get(fetcher, token, ['repos', owner, name, 'actions', 'runs', run.id, 'jobs'], '?per_page=100&filter=all')).jobs;
    // A feedback run stopped by the gate skips the report step.
    const skippedEarly = jobs.some(j => (j.steps ?? []).some(s => s.name === 'Report' && s.conclusion === 'skipped'));
    return {workflow: run.name, minutes: billedMinutes(jobs), skippedEarly};
  };
  const pages = async (page, acc) => {
    const list = await get(fetcher, token, ['repos', owner, name, 'actions', 'runs'], `${range}&page=${page}`);
    const rows = [...acc, ...await Promise.all(list.workflow_runs.filter(r => r.status === 'completed').map(row))];
    return list.workflow_runs.length < 100 || page >= 50 ? rows : pages(page + 1, rows);
  };
  const rows = await pages(1, []);
  return summarize(rows);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
  if (!args.repo || !args.since || !args.until || !(process.env.GH_TOKEN || args.gh)) { console.error('usage: GH_TOKEN=… ci-usage.mjs --repo o/r --since ISO --until ISO [--gh <path to gh>]'); process.exit(2); }
  // --gh: go through an authenticated gh CLI instead of a token (e.g. a local session).
  const {execFileSync} = await import('node:child_process');
  const viaGh = async url => {
    try {
      const body = JSON.parse(execFileSync(args.gh, ['api', url.replace('https://api.github.com/', '')], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}));
      return {ok: true, status: 200, json: async () => body};
    } catch {
      return {ok: false, status: 0, json: async () => ({})};
    }
  };
  const s = await usage({repo: args.repo, since: args.since, until: args.until, token: process.env.GH_TOKEN, ...(args.gh ? {fetcher: viaGh} : {})});
  console.log(`| workflow | runs | stopped early | billed minutes |\n| --- | --- | --- | --- |`);
  for (const [name, w] of Object.entries(s.byWorkflow).sort((a, b) => b[1].minutes - a[1].minutes)) console.log(`| ${name} | ${w.runs} | ${w.skipped} | ${w.minutes} |`);
  console.log(`| **total** | ${s.total.runs} | | **${s.total.minutes}** |`);
}
