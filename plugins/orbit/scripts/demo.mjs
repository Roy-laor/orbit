#!/usr/bin/env node
/* Two fictional contributors (Theo and Lena) share with a Friends group; Maya explores.
 * Writes examples/: the contributors' group CSVs, Maya's CSV and the Explore results.
 * Run: node scripts/demo.mjs */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E, load, save, build, importFiles, applyEdit } from './orbit-cli.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fx = path.join(root, 'tests', 'fixtures'); const out = path.join(root, 'examples');
const O = JSON.parse(fs.readFileSync(path.join(fx, 'owners.json'), 'utf8')); const TODAY = O.today;
const SRC = Object.fromEntries(E.SOURCES.map((s) => [s.key, s.id]));
const GROUP = { name: 'Friends', min: 40, kind: 'All', level: 1, pro: true, excludeTags: ['Current customer'], block: [] };

function workspace(who, files) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-demo-' + who + '-'));
  const W = load(ws); W.state = { owner: O[who], period: '5', scans: {} };
  for (const [src, f, und] of files) importFiles(W, SRC[src], [[path.basename(f), fs.readFileSync(path.join(fx, who, f), 'utf8')]], { today: TODAY, includeUndated: !!und });
  save(W); return W;
}
// the contributor confirms that the LinkedIn record and the email record are the same person
function confirmSame(W, names) {
  for (const name of names) {
    const people = build(load(W.ws), TODAY); const [a, ...rest] = people.filter((x) => x.n === name);
    if (rest.length) applyEdit(W, people, { pid: a.id, op: 'merge', others: rest.map((x) => x.id) });
    save(W, []);
  }
}
function curate(W, edits) {
  for (const [name, e] of edits) {
    const people = build(load(W.ws), TODAY); const p = people.find((x) => x.n === name && Number.isInteger(x.s)) || people.find((x) => x.n === name);
    if (!p) throw Error('Missing ' + name);
    applyEdit(W, people, Object.assign({ pid: p.id }, e)); save(W, []);
  }
  return build(load(W.ws), TODAY);
}
const csv = (W, people, g) => { const f = path.join(out, E.fileName(g.name, W.state.owner.name)); fs.writeFileSync(f, E.csvText(E.exportRows(people, g))); return f; };
const verified = (f) => ({ op: 'pro', fields: Object.assign({ status: 'verified', checked: TODAY }, f) });

fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (/^Orbit--|\.json$/.test(f)) fs.rmSync(path.join(out, f));

const theo = workspace('theo', [['linkedin', 'Connections.csv', true], ['gmail', 'mail.mbox'], ['calendar', 'calendar.ics']]);
confirmSame(theo, ['Dan Okafor', 'Nina Duarte', 'Omar Haddad']);
const theoPeople = curate(theo, [
  ['Dan Okafor', { op: 'set', fields: { l2: ['Commercial'] } }],
  ['Dan Okafor', verified({ position: 'CEO', company: 'Ironleaf Security', roles: ['Leadership'], industries: ['Cybersecurity'], location: 'Tel Aviv', sources: ['https://ironleaf.test/team'] })],
  ['Priya Shah', { op: 'set', fields: { l2: ['Investments'] } }],
  ['Priya Shah', verified({ position: 'Partner', company: 'Harbor Capital', roles: ['Investing'], industries: ['Private Equity'], location: 'London', sources: ['https://harborcap.test/people'] })],
  ['Nina Duarte', { op: 'set', fields: { l2: ['Partnerships'] } }],
  ['Nina Duarte', verified({ position: 'VP Sales', company: 'CivicGrid', roles: ['Sales'], industries: ['GovTech'], location: 'Austin', sources: ['https://civicgrid.test/about'] })],
  ['Omar Haddad', { op: 'set', fields: { l2: ['Advisors'] } }],
]);
const lena = workspace('lena', [['linkedin', 'Connections.csv', true], ['gmail', 'mail.mbox']]);
confirmSame(lena, ['Max Weber']);
const lenaPeople = curate(lena, [['Max Weber', { op: 'set', fields: { l2: ['Friends'] } }]]);

const files = [csv(theo, theoPeople, GROUP), csv(lena, lenaPeople, GROUP)];
const members = files.map((f) => { const fn = E.parseGroupFileName(path.basename(f), GROUP.name); return { name: fn.contributor, group: fn.group, rows: E.parseGroupCsv(fs.readFileSync(f, 'utf8')) }; });

const maya = workspace('maya', [['linkedin', 'Connections.csv'], ['google-contacts', 'google-contacts.csv', true], ['gmail', 'mail.mbox'], ['calendar', 'calendar.ics']]);
const mayaPeople = build(load(maya.ws), TODAY);
files.push(csv(maya, mayaPeople, Object.assign({}, GROUP, { min: 60 })));

const asks = [
  ['Who can introduce me to a cybersecurity CEO?', { text: 'cybersecurity CEO', titles: ['CEO'], industries: ['Cybersecurity'] }],
  ['Who in my Orbit works in GovTech sales?', { text: 'govtech sales', roles: ['Sales'], industries: ['GovTech'] }],
  ['Who do I know in private equity?', { text: 'private equity', industries: ['Private Equity'] }],
];
const explore = asks.map(([q, c]) => ({ question: q, criteria: c, results: E.explore(members, c, mayaPeople).map((e) => ({ n: e.n, co: e.co, met: e.met, missing: e.missing, paths: e.paths, direct: e.direct ? { sure: e.direct.sure, s: e.direct.s } : null, intro: E.introDraft(e, e.paths[0], O.maya.name) })) }));
fs.writeFileSync(path.join(out, 'explore-results.json'), JSON.stringify(explore, null, 2));
for (const f of files) console.log(path.relative(root, f), '·', E.parseGroupCsv(fs.readFileSync(f, 'utf8')).length, 'rows');
for (const x of explore) console.log(x.question, '→', x.results.map((r) => `${r.n} (${r.co}) via ${r.paths.map((p) => p.via).join(', ')}`).join('; ') || 'no match');
for (const W of [theo, lena, maya]) fs.rmSync(W.ws, { recursive: true, force: true });
