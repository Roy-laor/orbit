#!/usr/bin/env node
/* Orbit CLI · runs the same engine as the dashboard, on a workspace folder.
 *
 * A workspace folder mirrors the dashboard's database, one JSON file per document:
 *   <ws>/meta/state.json  <ws>/meta/links.json  <ws>/obs/*.json  <ws>/curated/*.json  <ws>/index/*.json
 *   <ws>/groups/*.json  <ws>/members/*.json
 * ArtifactData `list` with `out_dir: <ws>` writes exactly this layout, so Claude can pull the live
 * dashboard's data into a folder and run these commands on it.
 *
 * Commands
 *   init <ws> --name "Full Name" --email you@x [--aliases "a,b"] [--period all|90|1|3|5|custom --start --end]
 *   import <ws> <source> <file...> [--include-undated]     source: linkedin|google-contacts|calendar|gmail|whatsapp|apple-contacts|instagram|facebook
 *   build <ws> [--json]                                    rebuild the network and the index; prints a summary
 *   find <ws> <text>                                       search people (name, company, role, tags)
 *   explain <ws> <name or id>                              the score calculation for one person
 *   edit <ws> <id> '<json>'                                apply a curated edit (same fields as the edits inbox)
 *   preview <ws> --group "Orbit – Friends" [--min 70] [--kind All|Professional|Personal] [--level 0|1|2] [--pro] [--exclude-tags "Current customer"]
 *   export <ws> <outDir> (same options as preview)         writes Orbit--Group--You.csv
 *   validate <csv>                                         checks a group CSV
 *   explore <folderOfCsvs|ws> "<query>" [--criteria '{"titles":["CEO"],"industries":["Cybersecurity"]}'] [--group <name or id>] [--me <ws>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
export const E = require(path.join(here, '..', 'src', 'engine.js'));

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); };
const listDocs = (ws, col) => { const d = path.join(ws, col); if (!fs.existsSync(d)) return []; return fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => ({ id: f.slice(0, -5), data: readJson(path.join(d, f)) })); };
// ArtifactData out_dir files may wrap the body; accept both shapes
const body = (x) => (x && typeof x === 'object' && x.data && typeof x.data === 'object' && !x.recs && !x.owner && !x.rows) ? x.data : x;

export const chunkOf = E.chunkOf;

export function load(ws) {
  const state = body(readJson(path.join(ws, 'meta', 'state.json'), null)) || { owner: {}, period: '', scans: {}, groups: [] };
  const links = body(readJson(path.join(ws, 'meta', 'links.json'), null)) || { merges: [], splits: [] };
  const obs = Object.fromEntries(listDocs(ws, 'obs').map((d) => [d.id, body(d.data)]));
  const curated = {}; for (const d of listDocs(ws, 'curated')) Object.assign(curated, body(d.data).people || {});
  return { ws, state, links, obs, curated };
}
export function save(W, changedObs) {
  writeJson(path.join(W.ws, 'meta', 'state.json'), W.state);
  writeJson(path.join(W.ws, 'meta', 'links.json'), W.links);
  for (const id of changedObs || Object.keys(W.obs)) {
    const f = path.join(W.ws, 'obs', id + '.json');
    if (W.obs[id]) writeJson(f, W.obs[id]); else { try { fs.unlinkSync(f); } catch {} delete W.obs[id]; }
  }
  const chunks = {}; for (const [pid, c] of Object.entries(W.curated)) (chunks[chunkOf(pid)] ||= {})[pid] = c;
  for (const [id, people] of Object.entries(chunks)) writeJson(path.join(W.ws, 'curated', id + '.json'), { people });
}
export function coverageMeta(state) {
  const out = {};
  for (const [src, s] of Object.entries(state.scans || {})) out[src] = { cover: s.cover || [], partial: !!s.partial };
  return out;
}
export function build(W, today) {
  const obs = Object.values(W.obs).filter(Boolean);
  const people = E.buildNetwork({ obs, curated: W.curated, links: W.links, ownerInfo: W.state.owner, today, coverageMeta: coverageMeta(W.state) });
  E.attachDays(people, obs);
  return people;
}
export function writeIndex(W, people) {
  const rows = E.indexRows(people); const dir = path.join(W.ws, 'index');
  fs.rmSync(dir, { recursive: true, force: true });
  const N = E.INDEX_PART; for (let i = 0; i * N < Math.max(rows.length, 1); i++) writeJson(path.join(dir, 'i' + String(i).padStart(2, '0') + '.json'), { v: 1, built: E.isoDay(new Date()), rows: rows.slice(i * N, (i + 1) * N) });
}
const SRC = Object.fromEntries(E.SOURCES.map((s) => [s.key, s.id]));

export function importFiles(W, src, files, opts = {}) {
  const st = W.state; const today = opts.today || E.isoDay(new Date());
  const w = E.bounds(st.period, st.customStart, st.customEnd, today);
  if (!w) throw Error('Choose a time range first (init --period).');
  const changed = [], notes = [];
  for (const [name, text] of files) {
    const r = E.parseFile(src, name, text, { window: w, owner: st.owner, today, includeUndated: opts.includeUndated });
    notes.push(...r.notes);
    const stream = E.streamFor(src, name);
    changed.push(...E.applyRecords(W.obs, src, stream, w, r.records, { today }));
    const sc = (st.scans[src] ||= { cover: [], partial: false, last: '' });
    if (r.records.some((x) => x.days && Object.keys(x.days).length)) {
      const days = r.records.flatMap((x) => Object.keys(x.days || {})).sort();
      sc.cover = E.mergeIntervals([...sc.cover, [w.start || days[0], w.end]]);
    }
    sc.last = today; sc.route = 'file';
  }
  return { changed: [...new Set(changed)], notes };
}

export function applyEdit(W, people, e) { return E.applyEdit(W, people, e); }

/* ---------------- command line ---------------- */
function args(argv) { const a = { _: [] }; for (let i = 0; i < argv.length; i++) { const x = argv[i]; if (x.startsWith('--')) { const k = x.slice(2); const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; a[k] = v; } else a._.push(x); } return a; }
function groupOpts(a) { return { name: a.group || 'Orbit – Friends', min: +(a.min || 0), kind: a.kind || 'All', level: +(a.level || 0), pro: !!a.pro, excludeTags: a['exclude-tags'] ? String(a['exclude-tags']).split(',').map((s) => s.trim()) : [], block: [] }; }
function readMaybeZip(f, src) {
  const buf = fs.readFileSync(f);
  if (/\.zip$/i.test(f)) return E.unzip(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), src);
  return Promise.resolve([[path.basename(f), buf.toString('utf8')]]);
}
async function main() {
  const a = args(process.argv.slice(2)); const [cmd, ws, ...rest] = a._;
  if (!cmd || cmd === 'help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]); return; }
  if (cmd === 'validate') { const rows = E.parseGroupCsv(fs.readFileSync(ws, 'utf8')); const fn = E.parseGroupFileName(path.basename(ws)); console.log(JSON.stringify({ ok: true, rows: rows.length, file: fn }, null, 1)); return; }
  if (cmd === 'explore') {
    let members;
    if (fs.existsSync(path.join(ws, 'members'))) { // a workspace pulled from the dashboard: members/<group>__<who>__<part>.json
      const by = {};
      for (const d of listDocs(ws, 'members')) { const b = body(d.data); const k = d.id.replace(/__\d+$/, ''); (by[k] ||= { name: b.contributor, group: b.group, rows: [] }).rows.push(...(b.rows || [])); }
      members = Object.values(by).filter((m) => !a.group || m.group === a.group);
    } else {
      const files = fs.readdirSync(ws).filter((f) => /^Orbit--.*\.csv$/i.test(f));
      members = files.map((f) => { const fn = E.parseGroupFileName(f, a.group); return fn && !fn.duplicate ? { name: fn.contributor, group: fn.group, rows: E.parseGroupCsv(fs.readFileSync(path.join(ws, f), 'utf8')) } : null; }).filter(Boolean);
    }
    let crit = rest.join(' ') || a.q || '';
    if (a.criteria) crit = JSON.parse(a.criteria);
    const mine = a.me ? build(load(a.me)) : [];
    const res = E.explore(members, crit, mine);
    console.log(JSON.stringify(res.slice(0, 50), null, 1)); return;
  }
  if (!ws) throw Error('Missing workspace folder.');
  const W = load(ws);
  if (cmd === 'init') {
    W.state.owner = { name: a.name || W.state.owner.name || '', email: a.email || W.state.owner.email || '', aliases: a.aliases || W.state.owner.aliases || '', us: !!a.us };
    if (a.period) { W.state.period = String(a.period); W.state.customStart = a.start || ''; W.state.customEnd = a.end || ''; }
    W.state.scans ||= {}; W.state.groups ||= [];
    save(W, []); console.log('Workspace ready:', E.rangeText(E.bounds(W.state.period, W.state.customStart, W.state.customEnd))); return;
  }
  if (cmd === 'import') {
    const src = SRC[rest[0]]; if (src === undefined) throw Error('Unknown source ' + rest[0]);
    const files = []; for (const f of rest.slice(1)) files.push(...await readMaybeZip(f, src));
    const r = importFiles(W, src, files, { includeUndated: !!a['include-undated'], today: a.today });
    save(W, r.changed); console.log(JSON.stringify({ imported: rest[0], changed: r.changed.map((id) => 'obs/' + id + (W.obs[id] ? '' : ' (delete)')).concat(['meta/state']), notes: r.notes }, null, 1)); return;
  }
  const people = build(W, a.today);
  if (cmd === 'build') {
    writeIndex(W, people);
    const sum = { people: people.length, scored: people.filter((p) => Number.isInteger(p.s)).length, strong: people.filter((p) => p.s >= 70).length, review: people.filter((p) => p.unresolved).length, range: E.rangeText(E.bounds(W.state.period, W.state.customStart, W.state.customEnd, a.today)) };
    console.log(a.json ? JSON.stringify(people.map((p) => ({ id: p.id, n: p.n, co: p.co, s: p.s, q: p.quality, rev: p.unresolved, l2: p.l2 })), null, 1) : JSON.stringify(sum, null, 1)); return;
  }
  if (cmd === 'find') { const q = E.keystr(rest.join(' ')); console.log(JSON.stringify(people.filter((p) => E.keystr([p.n, p.co, p.role, ...p.l2, ...p.tags, p.pro ? E.proTags(p).join(' ') : ''].join(' ')).includes(q)).slice(0, 50).map((p) => ({ id: p.id, n: p.n, co: p.co, role: p.role, s: p.s, last: p.last, l2: p.l2, tags: p.tags })), null, 1)); return; }
  if (cmd === 'explain') {
    const q = rest.join(' '); const hits = people.filter((p) => p.id === q || E.nameKey(p.n) === E.nameKey(q));
    if (!hits.length) throw Error('No one named ' + q);
    console.log(JSON.stringify(hits.map((p) => ({ id: p.id, n: p.n, co: p.co, score: p.s, override: p.override, imported: p.imported, quality: p.quality, story: E.story(p, a.today), components: p.sc.components, adjustments: p.sc.adjustments, raw: p.sc.raw, text: E.explainText(p.sc), possibleDuplicate: p.dupe })), null, 1)); return;
  }
  if (cmd === 'edit') { const e = JSON.parse(rest.slice(1).join(' ')); e.pid ||= rest[0]; applyEdit(W, people, e); save(W, []); console.log('Saved.'); return; }
  if (cmd === 'preview' || cmd === 'export') {
    const g = groupOpts(a); const rows = E.exportRows(people, g);
    if (cmd === 'preview') { console.log(JSON.stringify({ group: g.name, rows: rows.length, excluded: people.length - rows.length, sample: rows.slice(0, 50) }, null, 1)); return; }
    const outDir = rest[0] || '.'; const f = path.join(outDir, E.fileName(g.name, W.state.owner.name));
    fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(f, E.csvText(rows)); console.log(f); return;
  }
  throw Error('Unknown command ' + cmd);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error('Error:', e.message); process.exit(1); });
