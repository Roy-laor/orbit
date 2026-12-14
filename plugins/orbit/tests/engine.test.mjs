// Run: node --test tests/   (from the plugin folder). Uses synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { E, load, save, build, importFiles, writeIndex, applyEdit } from '../scripts/orbit-cli.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fx = path.join(root, 'tests', 'fixtures');
if (!fs.existsSync(path.join(fx, 'owners.json'))) execFileSync('node', [path.join(root, 'scripts', 'make-synthetic.mjs')]);
const O = JSON.parse(fs.readFileSync(path.join(fx, 'owners.json'), 'utf8'));
const TODAY = O.today;
const SRC = Object.fromEntries(E.SOURCES.map((s) => [s.key, s.id]));
const read = (rel) => [path.basename(rel), fs.readFileSync(path.join(fx, rel), 'utf8')];
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-test-'));

function workspace(who, period, files) {
  const ws = tmp(); const W = load(ws);
  W.state = { owner: O[who], period, scans: {}, groups: [] };
  for (const [src, rels] of files) importFiles(W, SRC[src], rels.map(read), { today: TODAY, includeUndated: period === 'all' });
  save(W); return load(ws);
}
const byEmail = (people, e) => people.find((p) => p.emails.includes(e));
const ALEX = 'alex.morgan@northstar.test';
const MAYA_FILES = [['linkedin', ['maya/Connections.csv']], ['google-contacts', ['maya/google-contacts.csv']], ['gmail', ['maya/mail.mbox']], ['calendar', ['maya/calendar.ics']], ['whatsapp', ['maya/WhatsApp Chat with Sara Levi.txt', 'maya/WhatsApp Chat with Founders Circle.txt']], ['instagram', ['maya/instagram/inbox/saralevi_123/message_1.json']]];

test('a new workspace has no time range and refuses imports', () => {
  assert.equal(E.bounds('', '', '', TODAY), null);
  const W = load(tmp()); W.state = { owner: O.maya, period: '', scans: {} };
  assert.throws(() => importFiles(W, 3, [read('maya/mail.mbox')], { today: TODAY }), /time range/);
});

test('a three-year selection stays three years, inclusive', () => {
  const b = E.bounds('3', '', '', TODAY);
  assert.deepEqual([b.start, b.end], ['2023-12-15', '2026-12-14']);
  const wins = E.monthWindows(b);
  assert.equal(wins[0].start, '2023-12-15'); assert.equal(wins.at(-1).end, '2026-12-14'); assert.equal(wins.length, 37);
  const c = E.bounds('custom', '2025-01-01', '2025-01-31', TODAY); assert.deepEqual([c.start, c.end], ['2025-01-01', '2025-01-31']);
  assert.equal(E.bounds('custom', '2027-01-01', '2027-02-01', TODAY), null, 'custom end after today is refused');
  // records outside the window are dropped
  const W = workspace('maya', '90', [['gmail', ['maya/mail.mbox']]]);
  const days = Object.values(W.obs).flatMap((d) => Object.values(d.recs).flatMap((r) => Object.keys(r.d || {})));
  assert.ok(days.length > 0); assert.ok(days.every((d) => d >= E.bounds('90', '', '', TODAY).start && d <= TODAY));
});

test('undated saved contacts appear only with all history', () => {
  const W3 = workspace('maya', '3', [['google-contacts', ['maya/google-contacts.csv']]]);
  assert.equal(build(W3, TODAY).length, 0);
  const Wa = workspace('maya', 'all', [['google-contacts', ['maya/google-contacts.csv']]]);
  assert.equal(build(Wa, TODAY).length, 4);
});

test('repeating an import does not double count, and edits survive', () => {
  const W = workspace('maya', '5', MAYA_FILES);
  const before = build(W, TODAY); const alex = byEmail(before, ALEX);
  applyEdit(W, before, { pid: alex.id, op: 'set', fields: { l2: ['Colleagues', 'Friends'], tags: ['Current customer'], override: 88, note: 'Private note' } });
  save(W);
  const W2 = load(W.ws);
  for (const [src, rels] of MAYA_FILES) importFiles(W2, SRC[src], rels.map(read), { today: TODAY });
  save(W2);
  const after = build(load(W.ws), TODAY); const alex2 = after.find((p) => p.id === alex.id);
  assert.deepEqual(alex2.sc.raw, alex.sc.raw, 'same observations after re-import');
  assert.equal(alex2.s, 88); assert.deepEqual(alex2.l2, ['Colleagues', 'Friends']); assert.deepEqual(alex2.l1, ['Professional', 'Personal']);
  assert.equal(alex2.note, 'Private note'); assert.equal(after.length, before.length);
});

test('namesakes stay separate; a personal email never sets an employer', () => {
  const people = build(workspace('maya', 'all', MAYA_FILES), TODAY);
  const alexes = people.filter((p) => p.n === 'Alex Morgan');
  // LinkedIn has no email for Alex, so the LinkedIn record and the email+contacts record stay apart until confirmed
  assert.equal(alexes.length, 3, 'three Alex Morgan records');
  assert.ok(alexes.every((p) => p.dupe && p.unresolved), 'all flagged for review');
  const personal = alexes.find((p) => p.emails.some((e) => e.endsWith('gmail.com')));
  assert.equal(personal.co, ''); assert.deepEqual(personal.likely, [], 'a personal address never corroborates');
  const sara = people.find((p) => p.n === 'Sara Levi'); assert.equal(sara.co, '');
  const work = byEmail(people, ALEX); assert.equal(work.co, 'Northstar');
  const li = alexes.find((p) => p.sources.includes(0)); assert.ok(work.likely.includes(li.id), 'same name and company is a likely match');
  const rows = E.exportRows(people, { min: 0, kind: 'All', level: 0, block: [] });
  assert.ok(!rows.some((r) => r[0] === 'Alex Morgan'), 'unresolved records never reach a group file');
});

test('"Different people" clears the review flag and keeps them apart', () => {
  const W = workspace('maya', 'all', MAYA_FILES); let people = build(W, TODAY);
  const [a, b, c] = people.filter((p) => p.n === 'Alex Morgan');
  applyEdit(W, people, { pid: a.id, op: 'notSame', others: [b.id, c.id] }); applyEdit(W, people, { pid: b.id, op: 'notSame', others: [c.id] }); save(W);
  people = build(load(W.ws), TODAY);
  assert.ok(people.filter((p) => p.n === 'Alex Morgan').every((p) => !p.unresolved));
});

test('merging and undoing a merge', () => {
  const W = workspace('maya', 'all', MAYA_FILES); let people = build(W, TODAY);
  const a = byEmail(people, ALEX), b = people.find((p) => p.n === 'Alex Morgan' && p.sources.includes(0)); const n = people.length;
  applyEdit(W, people, { pid: a.id, op: 'merge', others: [b.id] }); save(W);
  people = build(load(W.ws), TODAY); assert.equal(people.length, n - 1);
  const merged = byEmail(people, ALEX); assert.ok(merged.sources.includes(0) && merged.sources.includes(3), 'merged record has both sources');
  applyEdit(load(W.ws), people, { pid: merged.id, op: 'unmerge' });
  const W2 = load(W.ws); W2.links.merges = []; save(W2);
  assert.equal(build(load(W.ws), TODAY).length, n);
});

test('scoring rules: evidence, caps, missing data and context-only signals', () => {
  const people = build(workspace('maya', '5', MAYA_FILES), TODAY);
  const by = (n, co) => people.find((p) => p.n === n && (co === undefined || p.co === co));
  const alex = byEmail(people, ALEX);
  assert.match(E.story(alex, TODAY), /Email messages in (1[0-2]|[5-9]) of the past 12 months/, 'story counts months across quarter documents');
  assert.ok(alex.s >= 70, 'frequent two-way contact over years scores high: ' + alex.s);
  assert.equal(alex.sc.components.reduce((s, c) => s + c.effective, 0), 100);
  assert.ok(alex.sc.components.every((c) => c.effective % 5 === 0));
  const dan = by('Dan Okafor'); assert.ok(dan.s <= 45, 'one-way email is capped: ' + dan.s); assert.equal(dan.sc.components.find((c) => c.key === 'reciprocity').value, 0);
  const omar = by('Omar Haddad'); assert.equal(omar.s, null, 'an unanswered invitation and a large meeting earn no score'); assert.equal(omar.sc.quality, 'Context only');
  const max = by('Max Weber'); assert.equal(max.s, null, 'group chat only = insufficient evidence'); assert.equal(max.sc.label, 'Insufficient evidence');
  const nina = by('Nina Duarte'); assert.equal(nina.s, null, 'LinkedIn plus a large-meeting invitation earns no score');
  const saras = people.filter((p) => p.n === 'Sara Levi');
  assert.equal(saras.length, 2, 'chat exports carry no identifiers, so WhatsApp and Instagram Sara stay apart until confirmed');
  assert.ok(!people.some((p) => /digest/i.test(p.n)), 'newsletters are excluded');
});

test('missing weights are reallocated in 5-point steps', () => {
  const sc = E.score({ bySource: { 3: { '2026-12-10': [1, 0, 0, 0, 0] } }, coverage: { 3: [['2026-12-01', '2026-12-14']] } }, TODAY);
  assert.equal(sc.components.find((c) => c.key === 'frequency').value, null, 'too little coverage to judge frequency');
  assert.equal(sc.components.reduce((s, c) => s + c.effective, 0), 100);
  assert.ok(sc.score <= 40);
});

test('confirming the same person combines channels', () => {
  const W = workspace('maya', '5', MAYA_FILES); let people = build(W, TODAY);
  const [a, b] = people.filter((p) => p.n === 'Sara Levi');
  applyEdit(W, people, { pid: a.id, op: 'merge', others: [b.id] }); save(W);
  const sara = build(load(W.ws), TODAY).find((p) => p.n === 'Sara Levi');
  assert.deepEqual(sara.sc.raw.channels.sort(), ['Instagram', 'WhatsApp']);
  assert.equal(sara.sc.components.find((c) => c.key === 'diversity').value, 65);
});

test('older LinkedIn connections only with the user\'s request', () => {
  const ws = tmp(); const W = load(ws); W.state = { owner: O.maya, period: '3', scans: {} };
  importFiles(W, 0, [read('maya/Connections.csv')], { today: TODAY }); save(W);
  const n1 = build(load(ws), TODAY).length;
  importFiles(W, 0, [read('maya/Connections.csv')], { today: TODAY, includeUndated: true }); save(W);
  const n2 = build(load(ws), TODAY).length;
  assert.ok(n2 > n1, `${n1} within three years, ${n2} with older connections`);
});

test('group CSV: L1, L2 and untagged previews; no private evidence', () => {
  const W = workspace('maya', 'all', MAYA_FILES); const people = build(W, TODAY);
  const alex = byEmail(people, ALEX);
  const li = people.find((p) => p.n === 'Alex Morgan' && p.sources.includes(0));
  const notAlex = people.find((p) => p.n === 'Alex Morgan' && p !== alex && p !== li);
  applyEdit(W, people, { pid: alex.id, op: 'merge', others: [li.id] });
  applyEdit(W, people, { pid: alex.id, op: 'notSame', others: [notAlex.id] });
  applyEdit(W, people, { pid: alex.id, op: 'set', fields: { l2: ['Investments'], note: 'secret note' } });
  applyEdit(W, people, { pid: alex.id, op: 'pro', fields: { status: 'verified', position: 'VP Product', company: 'Northstar', roles: ['Product'], industries: ['GovTech'], sources: ['https://example.test/bio'], checked: TODAY } });
  save(W); const ppl = build(load(W.ws), TODAY);
  const g = { name: 'Orbit – Friends', min: 0, kind: 'All', block: [] };
  const l0 = E.exportRows(ppl, { ...g, level: 0 }), l1 = E.exportRows(ppl, { ...g, level: 1 }), l2 = E.exportRows(ppl, { ...g, level: 2 }), pro = E.exportRows(ppl, { ...g, level: 2, pro: true });
  const row = (rows) => rows.find((r) => r[0] === 'Alex Morgan');
  assert.equal(row(l0)[3], ''); assert.equal(row(l1)[3], 'Professional'); assert.equal(row(l2)[3], 'Investments');
  assert.equal(row(pro)[3], 'Investments|Position: VP Product|Role: Product|Industry: GovTech');
  for (const rows of [l0, l1, l2, pro]) {
    const text = E.csvText(rows);
    assert.ok(!/@|secret|https?:|\d{4}-\d\d-\d\d|\+972/.test(text), 'no addresses, notes, links, dates or phones');
    assert.doesNotThrow(() => E.parseGroupCsv(text));
  }
  assert.throws(() => E.parseGroupCsv('person,company,proximity,tags\nA,B,50,Professional|Investments\n'), /mixes L1 and L2/);
  assert.throws(() => E.parseGroupCsv('person,company,proximity,tags\nA <a@b.c>,B,50,\n'), /address/);
});

test('two contributors, a later third member, and Explore', () => {
  const groupDir = tmp(); const g = { name: 'Orbit – Friends', min: 40, kind: 'All', level: 1, block: [] };
  for (const [who, files] of [['maya', MAYA_FILES], ['theo', [['linkedin', ['theo/Connections.csv']], ['gmail', ['theo/mail.mbox']], ['calendar', ['theo/calendar.ics']]]]]) {
    const W = workspace(who, '5', files); const people = build(W, TODAY);
    fs.writeFileSync(path.join(groupDir, E.fileName(g.name, O[who].name)), E.csvText(E.exportRows(people, g)));
  }
  const readMembers = () => fs.readdirSync(groupDir).map((f) => ({ f, fn: E.parseGroupFileName(f, g.name) })).filter((x) => x.fn).map((x) => ({ name: x.fn.contributor, group: x.fn.group, rows: E.parseGroupCsv(fs.readFileSync(path.join(groupDir, x.f), 'utf8')) }));
  const lena = build(workspace('lena', '5', [['linkedin', ['lena/Connections.csv']], ['gmail', ['lena/mail.mbox']]]), TODAY);
  const members = readMembers();
  assert.deepEqual(members.map((m) => m.name).sort(), ['Maya Rivers', 'Theo Grant']);
  const res = E.explore(members, { text: 'Nina Duarte' }, lena);
  const nina = res.find((r) => r.n === 'Nina Duarte'); assert.ok(nina, 'Theo\'s contact is discoverable');
  assert.deepEqual(nina.paths.map((p) => p.via), ['Theo Grant']);
  const priya = E.explore(members, 'Priya', lena).find((r) => r.n === 'Priya Shah');
  assert.ok(priya, 'Priya found'); assert.ok(priya.paths.length >= 1);
  const partial = E.explore(members, { titles: ['Nina'], locations: ['New York'] }, lena).find((r) => r.n === 'Nina Duarte');
  assert.ok(partial.partial && partial.missing.includes('New York'), 'missing criteria are labelled partial');
  // the later member sees the same current files
  assert.deepEqual(readMembers().map((m) => m.rows.length), members.map((m) => m.rows.length));
  // Lena's own direct contact is highlighted privately when it appears in a path
  const maxRow = E.explore([{ name: 'X', group: g.name, rows: [{ n: 'Max Weber', co: 'Orbit Labs', s: 50, tags: [] }] }], 'Max', lena)[0];
  assert.ok(maxRow.direct, 'existing direct relationship flagged');
});

test('a 10,000-contact network with no contributions has empty Explore', () => {
  const rows = ['First Name,Last Name,URL,Email Address,Company,Position,Connected On'];
  for (let i = 0; i < 10000; i++) rows.push(`Person${i},Test${i},https://www.linkedin.com/in/p${i},,Co${i % 300},Role,01 Jan 2020`);
  const ws = tmp(); const W = load(ws); W.state = { owner: O.maya, period: 'all', scans: {} };
  importFiles(W, 0, [['Connections.csv', rows.join('\n')]], { today: TODAY }); save(W);
  const t = Date.now(); const people = build(load(ws), TODAY);
  assert.equal(people.length, 10000); assert.ok(Date.now() - t < 8000, 'builds in under 8 s');
  assert.equal(E.explore([], 'anyone', people).length, 0);
  const sizes = fs.readdirSync(path.join(ws, 'obs')).map((f) => fs.statSync(path.join(ws, 'obs', f)).size);
  assert.ok(sizes.every((s) => s < 256 * 1024), 'every stored document fits the 256 KiB limit');
  writeIndex(W, people);
  const isz = fs.readdirSync(path.join(ws, 'index')).map((f) => fs.statSync(path.join(ws, 'index', f)).size);
  assert.ok(isz.every((s) => s < 256 * 1024), 'index documents fit too: ' + Math.max(...isz));
});

test('old Orbit chat updates and Network Builder files still import', () => {
  const w = E.bounds('all', '', '', TODAY);
  const bySrc = E.legacyUpdate([{ name: 'Example Person', company: '', role: '', signals: [{ id: 3, sent: 2, received: 1, days: ['2025-04-03', '2025-04-04'], group: false }] }], w, TODAY);
  assert.equal(Object.keys(bySrc[3][0].days).length, 2);
  const { records, curated } = E.legacyImport([{ person: 'Pat Example', company: 'Acme', proximity: 77, tags: ['Friends'] }]);
  const people = E.buildNetwork({ obs: [{ src: 8, stream: 'imported:x', recs: { [records[0].key]: { n: records[0].n, ids: records[0].ids, co: 'Acme', imported: 77 } } }], curated, today: TODAY });
  assert.equal(people[0].s, 77, 'imported score preserved'); assert.deepEqual(people[0].l2, ['Friends']);
});

test('Gmail addresses without dots still match the same person', () => {
  const W = workspace('maya', '5', MAYA_FILES);
  const msgs = E.gmailMessages({ threads: [{ id: 't', messages: [
    { id: 'g1', date: '2026-12-01T10:00:00Z', sender: 'alexmorgan@northstar.test', toRecipients: ['maya@orbit-demo.test'], labelIds: ['INBOX'] },
    { id: 'g2', date: '2026-12-02T10:00:00Z', sender: 'maya@orbit-demo.test', toRecipients: ['alexmorgan@northstar.test'], labelIds: ['SENT'] }] }] });
  const me = E.owner(O.maya); const w = E.bounds('5', '', '', TODAY);
  const r = E.mailRecords(msgs, me, w, TODAY);
  E.applyRecords(W.obs, 3, 'gmail:maya@orbit-demo.test', { start: '2026-12-01', end: '2026-12-02' }, [...r.map.values()], { today: TODAY }); save(W);
  const people = build(load(W.ws), TODAY);
  const alex = byEmail(people, ALEX);
  assert.ok(alex.streams.includes('gmail:maya@orbit-demo.test'), 'connector record joined the dotted address');
  assert.ok(!alex.emails.includes('alexmorgan@northstar.test'), 'the dotted address is shown');
});

test('connector payloads normalise to the same rules', () => {
  const me = { name: 'Maya Rivers', email: 'maya@orbit-demo.test' };
  const gm = E.gmailMessages({ threads: [{ id: 't', messages: [
    { id: 'a', date: '2026-12-01T10:00:00Z', sender: 'maya@orbit-demo.test', toRecipients: ['alex.morgan@northstar.test'], addressDisplayNames: [{ displayName: 'Alex Morgan', emailAddress: 'alex.morgan@northstar.test' }], labelIds: ['SENT'] },
    { id: 'b', date: '2026-12-02T10:00:00Z', sender: 'alex.morgan@northstar.test', toRecipients: ['maya@orbit-demo.test'], labelIds: ['INBOX'] },
    { id: 'c', date: '2026-12-02T11:00:00Z', sender: 'promo@shop.test', toRecipients: ['maya@orbit-demo.test'], labelIds: ['CATEGORY_PROMOTIONS'] }] }] });
  const r = E.mailRecords(gm, E.owner(me), E.bounds('90', '', '', TODAY), TODAY);
  assert.deepEqual([...r.map.keys()], ['alex.morgan@northstar.test']);
  assert.equal(r.map.get('alex.morgan@northstar.test').n, 'Alex Morgan');
  const cal = E.calendarEvents({ events: [{ id: 'e', start: { dateTime: '2026-12-07T11:00:00+02:00' }, status: 'confirmed', attendees: [{ email: 'maya@orbit-demo.test', self: true, responseStatus: 'accepted' }, { email: 'a@x.test', responseStatus: 'accepted' }, { email: 'b@x.test', responseStatus: 'needsAction' }] }] });
  const m = E.meetingRecords(cal, E.owner(me), E.bounds('90', '', '', TODAY), TODAY);
  assert.deepEqual(m.map.get('a@x.test').days['2026-12-07'], [0, 0, 1, 0, 0]);
  assert.deepEqual(m.map.get('b@x.test').days['2026-12-07'], [0, 0, 0, 1, 0], 'unanswered invitation earns no credit');
});
