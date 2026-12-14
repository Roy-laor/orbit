#!/usr/bin/env node
// Writes synthetic exports for fictional people into tests/fixtures/. Nothing here is real.
// Usage: node scripts/make-synthetic.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || path.join(here, '..', 'tests', 'fixtures');
const TODAY = '2026-12-14';

let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const day = (offset) => new Date(Date.parse(TODAY + 'T12:00:00Z') - offset * 86400000).toISOString().slice(0, 10);
const write = (rel, text) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

// Fictional contacts. Companies and domains are invented (.test is reserved for testing).
const people = {
  alexN: { n: 'Alex Morgan', email: 'alex.morgan@northstar.test', co: 'Northstar', role: 'VP Product', li: 'https://www.linkedin.com/in/alex-morgan-northstar' },
  alexP: { n: 'Alex Morgan', email: 'alexm.runs@gmail.com' },              // namesake, personal address only
  priya: { n: 'Priya Shah', email: 'priya@harborcap.test', co: 'Harbor Capital', role: 'Partner', li: 'https://www.linkedin.com/in/priya-shah-harbor' },
  dan: { n: 'Dan Okafor', email: 'dan@ironleaf.test', co: 'Ironleaf Security', role: 'CEO', li: 'https://www.linkedin.com/in/dan-okafor' },
  sara: { n: 'Sara Levi', email: 'sara.levi@gmail.com', phone: '+972 54 555 0101' }, // friend, personal email
  tom: { n: 'Tom Becker', email: 'tom@quillworks.test', co: 'Quillworks', role: 'Head of Sales', li: 'https://www.linkedin.com/in/tom-becker-q' },
  nina: { n: 'Nina Duarte', email: 'nina@civicgrid.test', co: 'CivicGrid', role: 'VP Sales', li: 'https://www.linkedin.com/in/nina-duarte' },
  omar: { n: 'Omar Haddad', email: 'omar@ledgerline.test', co: 'Ledgerline', role: 'CFO', li: 'https://www.linkedin.com/in/omar-haddad' },
  jo: { n: 'Jo Kim', email: 'jo.kim@northstar.test', co: 'Northstar', role: 'Engineer' },
  rina: { n: 'Rina Cohen', email: 'rina@brightpath.test', co: 'Brightpath PE', role: 'Principal', li: 'https://www.linkedin.com/in/rina-cohen-pe' },
  max: { n: 'Max Weber', email: 'max@orbitlabs.test', co: 'Orbit Labs', role: 'Founder' },
  newsletter: { n: 'Weekly Digest', email: 'newsletter@digest.test' },
};

function linkedIn(list) {
  const rows = ['Notes:', '"When exporting your connection data, you may notice that some of the email addresses are missing."', '', 'First Name,Last Name,URL,Email Address,Company,Position,Connected On'];
  for (const [p, connected] of list) { const [f, ...l] = p.n.split(' '); rows.push([f, l.join(' '), p.li || '', '', p.co || '', p.role || '', connected].map((v) => /,/.test(v) ? `"${v}"` : v).join(',')); }
  return rows.join('\n') + '\n';
}
function contactsCsv(list) {
  const rows = ['First Name,Middle Name,Last Name,Organization Name,Organization Title,E-mail 1 - Value,Phone 1 - Value'];
  for (const p of list) { const [f, ...l] = p.n.split(' '); rows.push([f, '', l.join(' '), p.co || '', p.role || '', p.email || '', p.phone || ''].join(',')); }
  return rows.join('\n') + '\n';
}
function mbox(me, threads) {
  // threads: [person, [[offset, 'out'|'in'], ...]]
  let s = '', n = 0;
  for (const [p, msgs] of threads) for (const [off, dir] of msgs) {
    const d = new Date(Date.parse(day(off) + 'T10:00:00Z')).toUTCString();
    const from = dir === 'out' ? `${me.n} <${me.email}>` : `${p.n} <${p.email}>`;
    const to = dir === 'out' ? `${p.n} <${p.email}>` : `${me.n} <${me.email}>`;
    const extra = p === people.newsletter ? 'List-Unsubscribe: <mailto:unsub@digest.test>\n' : '';
    s += `From x@x ${d}\nMessage-ID: <m${++n}@synthetic.test>\nDate: ${d}\nFrom: ${from}\nTo: ${to}\n${extra}Subject: (synthetic)\n\nSynthetic body that Orbit never stores.\n\n`;
  }
  return s;
}
function ics(me, meetings) {
  // meetings: [offset, [people], {status}]
  let s = 'BEGIN:VCALENDAR\nVERSION:2.0\n';
  meetings.forEach(([off, ps, opts = {}], i) => {
    const d = day(off).replace(/-/g, '');
    s += `BEGIN:VEVENT\nUID:evt${i}@synthetic.test\nDTSTART:${d}T090000Z\nSUMMARY:Synthetic meeting title (never stored)\nORGANIZER;CN=${me.n}:mailto:${me.email}\n`;
    s += `ATTENDEE;CN=${me.n};PARTSTAT=ACCEPTED:mailto:${me.email}\n`;
    for (const p of ps) s += `ATTENDEE;CN=${p.n};PARTSTAT=${opts.status || 'ACCEPTED'}:mailto:${p.email}\n`;
    s += 'END:VEVENT\n';
  });
  return s + 'END:VCALENDAR\n';
}
function whatsapp(me, other, offsets) {
  const lines = [];
  for (const off of offsets) { const [y, m, d] = day(off).split('-'); lines.push(`${d}/${m}/${y}, 20:1${off % 10} - ${other.n}: synthetic`); if (off % 2 === 0) lines.push(`${d}/${m}/${y}, 20:2${off % 10} - ${me.n}: synthetic reply`); }
  return lines.join('\n') + '\n';
}
function whatsappGroup(me, others, offsets) {
  const lines = [];
  for (const off of offsets) { const [y, m, d] = day(off).split('-'); for (const o of others) lines.push(`${d}/${m}/${y}, 09:00 - ${o.n}: synthetic group message`); lines.push(`${d}/${m}/${y}, 09:05 - ${me.n}: synthetic`); }
  return lines.join('\n') + '\n';
}
function instagram(me, other, offsets) {
  return JSON.stringify({ participants: [{ name: other.n }, { name: me.n }], messages: offsets.flatMap((off, i) => [{ sender_name: other.n, timestamp_ms: Date.parse(day(off) + 'T18:00:00Z'), content: 'synthetic' }, ...(i % 2 ? [] : [{ sender_name: me.n, timestamp_ms: Date.parse(day(off) + 'T18:05:00Z'), content: 'synthetic' }])]) }, null, 1);
}
const range = (a, b, step = 1) => { const r = []; for (let i = a; i <= b; i += step) r.push(i); return r; };

// ---- Contributor 1: Maya Rivers ----
const maya = { n: 'Maya Rivers', email: 'maya@orbit-demo.test' };
write('maya/Connections.csv', linkedIn([[people.alexN, '12 Mar 2018'], [people.priya, '03 Jun 2021'], [people.dan, '19 Jan 2023'], [people.tom, '07 Sep 2019'], [people.nina, '22 Feb 2024'], [people.rina, '15 Oct 2022']]));
write('maya/google-contacts.csv', contactsCsv([people.sara, people.alexP, { n: 'Alex Morgan', email: people.alexN.email, co: 'Northstar', role: 'VP Product' }, { n: 'Jo Kim', email: people.jo.email, co: 'Northstar', role: 'Engineer' }]));
write('maya/mail.mbox', mbox(maya, [
  [people.alexN, range(3, 1000, 21).flatMap((o, i) => [[o, 'out'], [o + 1, 'in']])],
  [people.priya, range(40, 400, 30).map((o, i) => [o, i % 2 ? 'in' : 'out'])],
  [people.dan, [[200, 'out'], [210, 'out'], [230, 'out']]],                       // one-way
  [people.tom, range(500, 1400, 60).map((o, i) => [o, i % 2 ? 'in' : 'out'])],     // older relationship
  [people.alexP, [[15, 'in'], [16, 'out']]],
  [people.newsletter, range(1, 300, 7).map((o) => [o, 'in'])],                    // bulk: ignored
]));
write('maya/calendar.ics', ics(maya, [
  ...range(10, 700, 45).map((o) => [o, [people.alexN]]),
  [60, [people.priya, people.rina]],
  [90, [people.nina, people.tom, people.dan, people.omar, people.jo], {}],          // large meeting: invitation only
  [120, [people.omar], { status: 'NEEDS-ACTION' }],                               // not accepted: no credit
]));
write('maya/WhatsApp Chat with Sara Levi.txt', whatsapp(maya, people.sara, range(2, 330, 6)));
write('maya/WhatsApp Chat with Founders Circle.txt', whatsappGroup(maya, [people.max, people.rina], range(5, 200, 15)));
write('maya/instagram/inbox/saralevi_123/message_1.json', instagram(maya, people.sara, range(20, 300, 25)));

// ---- Contributor 2: Theo Grant ----
const theo = { n: 'Theo Grant', email: 'theo@orbit-demo.test' };
write('theo/Connections.csv', linkedIn([[people.priya, '11 Nov 2017'], [people.nina, '01 May 2020'], [people.omar, '09 Aug 2016'], [people.dan, '30 Mar 2022']]));
write('theo/mail.mbox', mbox(theo, [
  [people.nina, range(5, 1500, 14).map((o, i) => [o, i % 3 ? 'in' : 'out'])],
  [people.omar, range(30, 900, 40).map((o, i) => [o, i % 2 ? 'in' : 'out'])],
  [people.dan, range(8, 300, 20).map((o, i) => [o, i % 2 ? 'in' : 'out'])],
]));
write('theo/calendar.ics', ics(theo, range(12, 400, 30).map((o) => [o, [people.nina]])));

// ---- Later member: Lena Park (joins after the others published) ----
const lena = { n: 'Lena Park', email: 'lena@orbit-demo.test' };
write('lena/Connections.csv', linkedIn([[people.max, '04 Apr 2021']]));
write('lena/mail.mbox', mbox(lena, [[people.max, range(4, 200, 9).map((o, i) => [o, i % 2 ? 'in' : 'out'])]]));

write('README.md', `# Synthetic fixtures\n\nGenerated by scripts/make-synthetic.mjs for ${TODAY}. Every person, company, address and phone number is invented.\nDomains use the reserved .test TLD. Never load these files into a real Orbit workspace.\n\n- maya/: Maya Rivers (contributor 1) · LinkedIn, Google Contacts, MBOX, ICS, WhatsApp, Instagram\n- theo/: Theo Grant (contributor 2) · LinkedIn, MBOX, ICS\n- lena/: Lena Park (joins later) · LinkedIn, MBOX\n`);
write('owners.json', JSON.stringify({ today: TODAY, maya: { name: maya.n, email: maya.email }, theo: { name: theo.n, email: theo.email }, lena: { name: lena.n, email: lena.email } }, null, 2));
console.log('Synthetic fixtures written to', out);
