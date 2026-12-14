/* Orbit engine · shared by the dashboard (browser) and Claude (Node).
 * Pure functions only: parsing, identity, scoring, sharing and search.
 * No network access, no storage. Every input is treated as untrusted data.
 */
(function (root) {
  'use strict';

  const SCORE_VERSION = 'orbit-score-v1';
  const SCHEMA = 1;

  // Source ids are stable. They match the original Orbit update format.
  const SOURCES = [
    { id: 0, key: 'linkedin', name: 'LinkedIn', format: 'Connections.csv · ZIP', route: 'file', url: 'https://www.linkedin.com/mypreferences/d/download-my-data',
      how: 'Request your data archive (the larger archive includes connections). When LinkedIn emails you, download the ZIP. Orbit reads only Connections.csv: names, profile URL, company, position and connection date.' },
    { id: 1, key: 'google-contacts', name: 'Google Contacts', format: 'Google CSV · vCard', route: 'file', url: 'https://contacts.google.com/',
      how: 'Open Google Contacts on a computer, select the contacts (or all), choose Export, then Google CSV.' },
    { id: 2, key: 'calendar', name: 'Google Calendar', format: 'Connector · ICS', route: 'connector', connector: 'Google Calendar', url: 'https://calendar.google.com/calendar/u/0/r/settings/export',
      how: 'Best: use the Google Calendar connector. Alternative: Settings → Import & export → Export, then select the ZIP or ICS. Orbit reads dates, attendee addresses and responses. Event titles and descriptions are never stored.' },
    { id: 3, key: 'gmail', name: 'Gmail', format: 'Connector · MBOX', route: 'connector', connector: 'Gmail', url: 'https://takeout.google.com/',
      how: 'Best: use the Gmail connector. Alternative: Google Takeout → deselect all → Mail → choose labels → download the ZIP. Orbit reads sender, recipients and dates only. Subjects and message text are never read or stored.' },
    { id: 4, key: 'whatsapp', name: 'WhatsApp', format: 'Exported TXT · ZIP', route: 'file', url: 'https://faq.whatsapp.com/1180414079177245/',
      how: 'On your phone, open a chat → More → Export chat → Without media. Repeat for each chat you want. Set your WhatsApp display name under Your details first. Message text is read in your browser to find dates and senders, then discarded.' },
    { id: 5, key: 'apple-contacts', name: 'Apple Contacts', format: 'vCard · VCF', route: 'file', url: 'https://www.icloud.com/contacts/',
      how: 'On icloud.com/contacts or the Contacts app, select contacts and choose Export vCard.' },
    { id: 6, key: 'instagram', name: 'Instagram', format: 'JSON · ZIP', route: 'file', url: 'https://accountscenter.instagram.com/info_and_permissions/',
      how: 'Accounts Center → Your information and permissions → Export your information → Instagram → Messages → All time → JSON → no media.' },
    { id: 7, key: 'facebook', name: 'Facebook', format: 'JSON · ZIP', route: 'file', url: 'https://accountscenter.facebook.com/info_and_permissions/',
      how: 'Accounts Center → Your information and permissions → Export your information → Facebook → Messages → All time → JSON → no media.' },
  ];
  const IMPORTED = 8; // Network Builder / earlier Orbit private file
  const CHANNEL = { 2: 'Meetings', 3: 'Email', 4: 'WhatsApp', 6: 'Instagram', 7: 'Facebook' };
  const MESSAGING = [3, 4, 6, 7];
  const STATIC_SOURCES = [0, 1, 5, IMPORTED];

  const L2 = {
    Commercial: 'Professional', Investments: 'Professional', Colleagues: 'Professional', Advisors: 'Professional', Partnerships: 'Professional',
    Friends: 'Personal', Family: 'Personal', School: 'Personal', Hobbies: 'Personal',
  };
  const SUGGESTED_PRIVATE_TAGS = ['Current customer', 'Former customer', 'Investor', 'Former colleague', 'Mentor'];
  const ROLE_TAGS = ['Sales', 'Product', 'Engineering', 'Marketing', 'Operations', 'Finance', 'HR', 'Legal', 'Design', 'Business Development', 'Investing', 'Leadership'];
  const INDUSTRY_TAGS = ['Cybersecurity', 'GovTech', 'Real Estate', 'Fintech', 'HealthTech', 'Education', 'Enterprise Software', 'Media', 'AdTech', 'Private Equity', 'Venture Capital'];

  const WEIGHTS = [
    { key: 'frequency', name: 'Frequency', base: 25 },
    { key: 'recency', name: 'Recency', base: 20 },
    { key: 'reciprocity', name: 'Reciprocity', base: 15 },
    { key: 'type', name: 'Interaction type', base: 20 },
    { key: 'longevity', name: 'Longevity', base: 10 },
    { key: 'diversity', name: 'Channel diversity', base: 10 },
  ];

  /* ---------- small helpers ---------- */
  const DAY = 86400000;
  const isoDay = (d) => (d instanceof Date && Number.isFinite(+d)) ? d.toISOString().slice(0, 10) : '';
  const validDay = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && isoDay(new Date(s + 'T00:00:00Z')) === s;
  const dayNum = (s) => Date.parse(s + 'T00:00:00Z') / DAY;
  const addDays = (s, n) => isoDay(new Date(Date.parse(s + 'T00:00:00Z') + n * DAY));
  const keystr = (s) => String(s == null ? '' : s).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const nameKey = (s) => keystr(s).replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
  const clean = (s, max = 120) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const uniq = (a) => [...new Set(a)];
  const FREE_MAIL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|gmx|mail|yandex|zoho|walla|012|bezeqint|netvision)\./i;
  const AUTOMATED = /(no-?reply|do-?not-?reply|notifications?@|notify@|mailer-daemon|postmaster@|newsletter|bounce|updates?@|alerts?@|digest@|news@|marketing@|info@|support@|hello@|team@|billing@|receipts?@|invoice|calendar-notification|@.*\.(mailchimp|sendgrid|hubspot)|@noreply|@notifications)/i;

  function normEmail(e) {
    let s = keystr(e).replace(/^mailto:/, '');
    const m = s.match(/^([^@\s]+)@([^@\s]+\.[^@\s]+)$/);
    if (!m) return '';
    let [, local, domain] = m;
    if (domain === 'gmail.com' || domain === 'googlemail.com') { local = local.split('+')[0].replace(/\./g, ''); domain = 'gmail.com'; }
    return local + '@' + domain;
  }
  // Gmail search results can drop the dots before the @, so identity also matches on a dot-free form
  const dotless = (n) => n ? n.replace(/^([^@]+)@/, (m, l) => l.replace(/\./g, '') + '@') : '';
  function normPhone(p) {
    const d = String(p || '').replace(/[^\d+]/g, '');
    const digits = d.replace(/\D/g, '');
    return digits.length >= 8 ? digits.slice(-10) : '';
  }
  function normUrl(u) {
    const s = keystr(u).replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    return /linkedin\.com\/in\//.test(s) ? s : '';
  }
  function hash(str) { // FNV-1a, deterministic, non-cryptographic
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }
  const segment = (s) => String(s).replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').replace(/^\.+$/, '_').slice(0, 150);

  function owner(o) {
    o = o || {};
    const aliases = String(o.aliases || '').split(',').map((x) => x.trim()).filter(Boolean);
    const emails = new Set([o.email, ...aliases].map(normEmail).filter(Boolean));
    const names = new Set([o.name, ...aliases].filter((x) => x && !String(x).includes('@')).map(nameKey).filter(Boolean));
    const dl = new Set([...emails].map(dotless));
    return { name: clean(o.name, 80), emails, dl, names, us: !!o.us, isMe: (v) => { if (!v) return false; const e = normEmail(v); return e ? dl.has(dotless(e)) : names.has(nameKey(v)); } };
  }

  /* ---------- time range ---------- */
  function bounds(period, customStart, customEnd, now) {
    const t = now ? new Date(now) : new Date();
    const end = isoDay(new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())));
    if (period === 'all') return { start: '', end, period };
    if (period === 'custom') {
      if (validDay(customStart) && validDay(customEnd) && customStart <= customEnd && customEnd <= end) return { start: customStart, end: customEnd, period };
      return null;
    }
    if (period === '90') return { start: addDays(end, -89), end, period };
    if (['1', '3', '5'].includes(String(period))) {
      const d = new Date(end + 'T00:00:00Z'); const m = d.getUTCMonth();
      d.setUTCFullYear(d.getUTCFullYear() - Number(period));
      if (d.getUTCMonth() !== m) d.setUTCDate(0);
      return { start: addDays(isoDay(d), 1), end, period };
    }
    return null;
  }
  function rangeText(b) {
    if (!b) return 'Choose a time range first.';
    return b.start ? `${b.start} through ${b.end} inclusive` : `All available history through ${b.end}`;
  }
  const inWindow = (day, w) => !!w && validDay(day) && day <= w.end && (!w.start || day >= w.start);
  function quarterOf(day) { const [y, m] = day.split('-'); return y + 'Q' + (Math.floor((+m - 1) / 3) + 1); }
  function quarterRange(q) { const y = +q.slice(0, 4), n = +q.slice(5); const sm = (n - 1) * 3; return [isoDay(new Date(Date.UTC(y, sm, 1))), isoDay(new Date(Date.UTC(y, sm + 3, 0)))]; }
  function monthWindows(w, earliest) { // oldest to newest, inclusive windows
    const start = w.start || earliest || addDays(w.end, -365 * 20);
    const out = []; let cur = start;
    while (cur <= w.end) {
      const d = new Date(cur + 'T00:00:00Z');
      const monthEnd = isoDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
      const e = monthEnd < w.end ? monthEnd : w.end;
      out.push({ start: cur, end: e }); cur = addDays(e, 1);
    }
    return out;
  }

  /* ---------- intervals (coverage) ---------- */
  function mergeIntervals(list) {
    const a = list.filter((x) => x && x[0] && x[1] && x[0] <= x[1]).map((x) => [x[0], x[1]]).sort((x, y) => x[0] < y[0] ? -1 : 1);
    const out = [];
    for (const iv of a) { const last = out[out.length - 1]; if (last && iv[0] <= addDays(last[1], 1)) { if (iv[1] > last[1]) last[1] = iv[1]; } else out.push(iv); }
    return out;
  }
  function overlapDays(ivs, s, e) { let n = 0; for (const [a, b] of ivs) { const lo = a > s ? a : s, hi = b < e ? b : e; if (lo <= hi) n += dayNum(hi) - dayNum(lo) + 1; } return n; }
  function subtractInterval(ivs, s, e) {
    const out = [];
    for (const [a, b] of ivs) { if (b < s || a > e) { out.push([a, b]); continue; } if (a < s) out.push([a, addDays(s, -1)]); if (b > e) out.push([addDays(e, 1), b]); }
    return out;
  }

  /* ---------- observation documents ----------
   * A record: { key, n, ids:[...], co, role, connected, src, days:{ 'YYYY-MM-DD':[out,in,meet,invite,group] } }
   * Documents: obs/<stream>__<YYYYQn> for dated records, obs/<stream>__static-<k> for saved contacts.
   * A scan of a stream over a window REPLACES that stream's days inside the window, so repeating
   * an import never double counts. Several streams of one source combine by the daily maximum.
   */
  const STATIC_PART = 700;
  const SHARDS = 4;
  function docId(stream, part) { return segment(stream) + '__' + part; }

  function applyRecords(docs, src, stream, window, records, opts) {
    opts = opts || {};
    const changed = new Set();
    const dated = [], fixed = [];
    for (const r of records) (r.days && Object.keys(r.days).length ? dated : fixed).push(r);
    if (STATIC_SOURCES.includes(src) || opts.static) {
      // a saved-contact file replaces the stream's previous static set
      for (const id of Object.keys(docs)) if (docs[id] && docs[id].stream === stream && /__static-/.test(id)) { docs[id] = null; changed.add(id); }
      const list = [...fixed, ...dated];
      for (let k = 0; k * STATIC_PART < Math.max(list.length, 1); k++) {
        const id = docId(stream, 'static-' + k);
        const recs = {};
        for (const r of list.slice(k * STATIC_PART, (k + 1) * STATIC_PART)) recs[r.key] = compactRecord(r, true);
        docs[id] = { v: SCHEMA, src, stream, part: 'static-' + k, imported: opts.today || '', window: window ? [window.start || '', window.end] : null, recs };
        changed.add(id);
      }
      return [...changed];
    }
    if (!window) throw Error('A time window is required.');
    const start = window.start || (dated.length ? dated.flatMap((r) => Object.keys(r.days)).sort()[0] : window.end);
    // remove this stream's existing days inside the replaced window, in every shard
    for (const id of Object.keys(docs)) {
      const doc0 = docs[id]; if (!doc0 || doc0.stream !== stream || /__static-/.test(id)) continue;
      const [qs, qe] = quarterRange(doc0.part.split('-')[0]);
      const lo = start > qs ? start : qs, hi = window.end < qe ? window.end : qe; if (lo > hi) continue;
      const doc = JSON.parse(JSON.stringify(doc0));
      for (const k of Object.keys(doc.recs)) { const rec = doc.recs[k]; for (const d of Object.keys(rec.d || {})) if (d >= lo && d <= hi) delete rec.d[d]; if (!Object.keys(rec.d || {}).length) delete doc.recs[k]; }
      doc.cover = mergeIntervals([...(doc.cover || []), [lo, hi]]);
      docs[id] = Object.keys(doc.recs).length ? doc : null; changed.add(id);
    }
    // add the new days; each quarter is split into shards so a busy mailbox stays under the document size limit
    for (const r of dated) {
      const shard = parseInt(hash(r.key), 36) % SHARDS;
      for (const [d, c] of Object.entries(r.days)) {
        if (d < start || d > window.end) continue;
        const q = quarterOf(d), part = q + '-' + shard, id = docId(stream, part);
        let doc = docs[id];
        if (!doc) { const [qs, qe] = quarterRange(q); doc = docs[id] = { v: SCHEMA, src, stream, part, cover: [[start > qs ? start : qs, window.end < qe ? window.end : qe]], recs: {} }; }
        const rec = doc.recs[r.key] || (doc.recs[r.key] = compactRecord(r, false));
        if (!rec.n || rec.n.includes('@')) rec.n = clean(r.n);
        rec.ids = uniq([...(rec.ids || []), ...(r.ids || [])]);
        rec.d[d] = c.map((x) => Math.max(0, Math.round(x || 0)));
        changed.add(id);
      }
    }
    return [...changed];
  }
  function compactRecord(r, isStatic) {
    const o = { n: clean(r.n), ids: uniq(r.ids || []) };
    if (r.co) o.co = clean(r.co); if (r.role) o.role = clean(r.role); if (r.connected) o.connected = r.connected;
    if (r.imported != null) o.imported = r.imported; if (r.labels) o.labels = r.labels;
    if (!isStatic) o.d = {};
    else if (r.days && Object.keys(r.days).length) o.d = r.days;
    return o;
  }

  /* ---------- identity ---------- */
  function idsFor({ src, key, emails = [], phones = [], url = '' }) {
    const ids = ['k:' + src + ':' + keystr(key)];
    for (const e of emails) { const n = normEmail(e); if (n) ids.push('e:' + n); }
    for (const p of phones) { const n = normPhone(p); if (n) ids.push('p:' + n); }
    const u = normUrl(url); if (u) ids.push('u:' + u);
    return uniq(ids);
  }
  function UF() { const p = new Map(); const f = (x) => { if (!p.has(x)) p.set(x, x); let r = x; while (p.get(r) !== r) r = p.get(r); while (p.get(x) !== r) { const n = p.get(x); p.set(x, r); x = n; } return r; }; return { find: f, union: (a, b) => { const ra = f(a), rb = f(b); if (ra !== rb) p.set(ra < rb ? rb : ra, ra < rb ? ra : rb); } }; }
  const ID_RANK = { u: 0, e: 1, p: 2, k: 3 };
  function pickId(ids) { return [...ids].sort((a, b) => (ID_RANK[a[0]] - ID_RANK[b[0]]) || (a < b ? -1 : 1))[0]; }
  const pidOf = (id) => 'p' + hash(id);

  /* ---------- scoring ---------- */
  function table(v, steps) { for (const [lim, val] of steps) if (v <= lim) return val; return steps[steps.length - 1][1]; }
  function allocate(avail) { // 5-point units, largest remainder, total 100
    const sum = avail.reduce((s, w) => s + w.base, 0);
    const bins = avail.map((w) => { const exact = 20 * w.base / sum; return { w, u: Math.floor(exact), rem: exact - Math.floor(exact) }; });
    let left = 20 - bins.reduce((s, b) => s + b.u, 0);
    for (const b of [...bins].sort((x, y) => (y.rem - x.rem) || (y.w.base - x.w.base))) { if (left <= 0) break; b.u++; left--; }
    return new Map(bins.map((b) => [b.w.key, b.u * 5]));
  }

  /* agg: { bySource: { src: { day: [o,i,m,v,g] } }, listed:[srcIds], coverage: { src: [[s,e],...] } } */
  function score(agg, today) {
    today = today || isoDay(new Date());
    const direct = new Map(); // day -> {meet, msg, channels:Set}
    let out = 0, inn = 0, groupDays = new Set(), inviteDays = new Set();
    const channels = new Set();
    for (const [srcStr, days] of Object.entries(agg.bySource || {})) {
      const src = +srcStr;
      for (const [d, c] of Object.entries(days)) {
        if (d > today) continue;
        const [o, i, m, v, g] = c;
        if (src === 2) {
          if (m > 0) { const x = direct.get(d) || { meet: 0, msg: 0, ch: new Set() }; x.meet++; x.ch.add(2); direct.set(d, x); channels.add(2); }
          else if (v > 0) inviteDays.add(d);
        } else if (MESSAGING.includes(src)) {
          if (o + i > 0) { const x = direct.get(d) || { meet: 0, msg: 0, ch: new Set() }; x.msg++; x.ch.add(src); direct.set(d, x); out += o; inn += i; channels.add(src); }
          else if (g > 0) groupDays.add(d);
        }
      }
    }
    const days = [...direct.keys()].sort();
    const meetDays = days.filter((d) => direct.get(d).meet > 0).length;
    const raw = {
      directDays: days.length, meetingDays: meetDays, messagesSent: out, messagesReceived: inn,
      groupOnlyDays: [...groupDays].filter((d) => !direct.has(d)).length, invitationOnlyDays: [...inviteDays].filter((d) => !direct.has(d)).length,
      channels: [...channels].map((c) => CHANNEL[c]), first: days[0] || '', last: days[days.length - 1] || '', listed: (agg.listed || []).map((s) => (SOURCES[s] || { name: 'Imported' }).name),
    };
    const comps = WEIGHTS.map((w) => ({ key: w.key, name: w.name, base: w.base, value: null, missing: '', observed: '' }));
    const C = Object.fromEntries(comps.map((c) => [c.key, c]));
    if (!days.length) {
      for (const c of comps) c.missing = 'No direct exchange observed';
      return { version: SCORE_VERSION, score: null, label: 'Insufficient evidence', quality: raw.groupOnlyDays || raw.invitationOnlyDays || raw.listed.length ? 'Context only' : 'None', components: comps, adjustments: [], raw };
    }
    // Frequency, adjusted for the coverage actually observed in the last 365 days
    const yearStart = addDays(today, -364);
    const cov = mergeIntervals(Object.entries(agg.coverage || {}).filter(([s]) => +s === 2 || MESSAGING.includes(+s)).flatMap(([, iv]) => iv));
    const covered = cov.length ? overlapDays(cov, yearStart, today) : 365;
    const active = days.filter((d) => d >= yearStart).length;
    if (covered < 30) C.frequency.missing = 'Less than 30 days of the past year were scanned';
    else {
      const rate = active * 365 / covered;
      C.frequency.value = table(rate, [[0, 0], [1, 10], [3, 25], [6, 40], [12, 55], [24, 70], [52, 85], [Infinity, 100]]);
      C.frequency.observed = `${active} active day${active === 1 ? '' : 's'} in ${covered} scanned day${covered === 1 ? '' : 's'} of the past year` + (covered < 365 ? ` (about ${Math.round(rate)} per full year)` : '');
    }
    // Recency
    const age = Math.max(0, Math.round(dayNum(today) - dayNum(raw.last)));
    C.recency.value = table(age, [[7, 100], [30, 90], [90, 75], [180, 60], [365, 45], [730, 30], [1825, 15], [Infinity, 5]]);
    C.recency.observed = `Last direct exchange ${raw.last} (${age} day${age === 1 ? '' : 's'} ago)`;
    // Reciprocity: meetings both people accepted count once in each direction
    const ro = out + meetDays, ri = inn + meetDays;
    if (ro + ri < 2) C.reciprocity.missing = 'Fewer than two direct interactions';
    else if (!ro || !ri) { C.reciprocity.value = 0; C.reciprocity.observed = ro ? `${ro} outgoing, none returned` : `${ri} incoming, none answered`; }
    else { C.reciprocity.value = Math.round(40 + 60 * Math.min(ro, ri) / Math.max(ro, ri)); C.reciprocity.observed = `${out} sent · ${inn} received · ${meetDays} mutual meeting day${meetDays === 1 ? '' : 's'}`; }
    // Interaction type: small accepted meetings 100, direct messages 70; groups and invitations are context only
    C.type.value = Math.round((meetDays * 100 + (days.length - meetDays) * 70) / days.length);
    C.type.observed = `${meetDays} small-meeting day${meetDays === 1 ? '' : 's'}, ${days.length - meetDays} direct-message day${days.length - meetDays === 1 ? '' : 's'}` + (raw.groupOnlyDays ? ` · ${raw.groupOnlyDays} group-only days (context, no credit)` : '') + (raw.invitationOnlyDays ? ` · ${raw.invitationOnlyDays} invitation-only days (no credit)` : '');
    // Longevity
    if (days.length < 2) C.longevity.missing = 'Only one day of direct contact';
    else { const span = dayNum(raw.last) - dayNum(raw.first); C.longevity.value = table(-span, [[-3652, 100], [-1826, 90], [-1095, 75], [-365, 60], [-182, 40], [-30, 25], [Infinity, 10]]); C.longevity.observed = `${raw.first} to ${raw.last} (${Math.round(span / 30.4)} months)`; }
    // Channel diversity
    C.diversity.value = table(channels.size, [[1, 35], [2, 65], [3, 85], [Infinity, 100]]);
    C.diversity.observed = raw.channels.join(', ');
    // Effective weights
    const avail = WEIGHTS.filter((w) => C[w.key].value !== null);
    const eff = allocate(avail);
    let total = 0;
    for (const c of comps) { c.effective = eff.get(c.key) || 0; c.points = c.value === null ? 0 : +(c.value * c.effective / 100).toFixed(1); total += c.points; }
    // Sufficiency rules
    const adjustments = []; let cap = 100;
    const capAt = (v, why) => { if (v < cap) { cap = v; } adjustments.push({ cap: v, reason: why }); };
    if (days.length === 1) capAt(40, 'Only one day of direct contact');
    if (C.reciprocity.value === 0) capAt(45, 'One-way communication only');
    if (days.length < 4) capAt(60, 'Fewer than four days of direct contact');
    if (days.length < 12 || !(C.reciprocity.value > 0)) capAt(80, 'Scores above 80 need at least 12 days of two-way contact');
    const rounded = Math.round(total);
    const s = Math.min(cap, rounded);
    const applied = adjustments.filter((a) => a.cap < rounded);
    // Evidence quality is separate from strength
    const partial = (agg.partialSources || []).length > 0;
    let quality = days.length >= 12 ? 'High' : days.length >= 4 ? 'Medium' : 'Low';
    if (partial) quality = quality === 'High' ? 'Medium' : 'Low';
    return { version: SCORE_VERSION, score: s, computed: rounded, label: '', quality, components: comps, adjustments: applied, raw };
  }

  function explainText(sc) {
    if (!sc || sc.score === null) return 'Insufficient evidence: no direct exchange observed. Saved contacts, group chats and calendar invitations are context only.';
    const parts = sc.components.filter((c) => c.value !== null).map((c) => `${c.name} ${c.value}×${c.effective}% = ${c.points}`);
    const miss = sc.components.filter((c) => c.value === null).map((c) => `${c.name} unavailable (${c.missing})`);
    const adj = sc.adjustments.map((a) => `capped at ${a.cap}: ${a.reason}`);
    return [parts.join(' · ') + ` → ${sc.computed}`, ...miss, ...adj].join('; ');
  }

  /* ---------- the network ---------- */
  function buildNetwork(input) {
    const { obs = [], curated = {}, links = {}, ownerInfo = {}, today: todayIn, coverageMeta = {} } = input;
    const today = todayIn || isoDay(new Date());
    const me = owner(ownerInfo);
    const uf = UF();
    const records = [];
    const detached = new Set(links.splits || []);
    for (const doc of obs) {
      if (!doc || !doc.recs) continue;
      for (const [key, rec] of Object.entries(doc.recs)) {
        const rid = doc.stream + '|' + key;
        let ids = (rec.ids && rec.ids.length ? rec.ids : ['k:' + doc.src + ':' + keystr(key)]).filter((id) => !(id.startsWith('e:') && me.dl.has(dotless(id.slice(2)))));
        if (detached.has(rid)) ids = ['r:' + rid];
        if (!ids.length) continue;
        records.push({ rid, doc, key, rec, ids });
        for (let i = 1; i < ids.length; i++) uf.union(ids[0], ids[i]);
        for (const id of ids) if (id.startsWith('e:')) uf.union(ids[0], 'd:' + dotless(id.slice(2)));
        uf.find(ids[0]);
      }
    }
    for (const [a, b] of links.merges || []) uf.union(a, b);
    // Curated documents attach by any identifier they were saved under.
    const curatedByAnchor = new Map();
    for (const [pid, c] of Object.entries(curated)) for (const a of (c && c.anchors) || []) curatedByAnchor.set(a, pid);
    const comps = new Map();
    for (const r of records) { const root = uf.find(r.ids[0]); if (!comps.has(root)) comps.set(root, []); comps.get(root).push(r); }
    const people = [];
    for (const recs of comps.values()) {
      const allIds = uniq(recs.flatMap((r) => r.ids));
      let pid = null;
      for (const id of allIds) if (curatedByAnchor.has(id)) { pid = curatedByAnchor.get(id); break; }
      if (!pid) pid = pidOf(pickId(allIds));
      const cur = curated[pid] || {};
      // names and companies: confirmed profile data first
      const named = recs.map((r) => ({ src: r.doc.src, n: r.rec.n, co: r.rec.co, role: r.rec.role, asOf: r.doc.imported || r.rec.connected || '', connected: r.rec.connected || '' }));
      const profile = named.filter((x) => [0, 1, 5, IMPORTED].includes(x.src));
      const nameCounts = {}; for (const x of named) if (x.n && !x.n.includes('@')) nameCounts[x.n] = (nameCounts[x.n] || 0) + (profile.includes(x) ? 100 : 1);
      const bestName = Object.entries(nameCounts).sort((a, b) => b[1] - a[1])[0];
      const fallbackEmail = allIds.find((i) => i.startsWith('e:'));
      const autoName = bestName ? bestName[0] : fallbackEmail ? fallbackEmail.slice(2) : 'Unnamed contact';
      const companies = profile.filter((x) => x.co).sort((a, b) => (b.src === 0) - (a.src === 0) || (b.asOf > a.asOf ? 1 : -1));
      const coConflict = uniq(companies.map((x) => keystr(x.co))).length > 1;
      // aggregate days: max per day across streams of one source
      const bySource = {}; const listed = new Set(); const coverage = {}; const streams = new Set();
      for (const r of recs) {
        const src = r.doc.src; streams.add(r.doc.stream);
        if (STATIC_SOURCES.includes(src)) listed.add(src);
        const into = bySource[src] || (bySource[src] = {});
        for (const [d, c] of Object.entries(r.rec.d || {})) { const p = into[d] || [0, 0, 0, 0, 0]; into[d] = p.map((x, i) => Math.max(x, c[i] || 0)); }
        if (r.doc.cover) coverage[src] = mergeIntervals([...(coverage[src] || []), ...r.doc.cover]);
      }
      for (const s of Object.keys(coverage)) coverage[s] = mergeIntervals([...coverage[s], ...((coverageMeta[s] || {}).cover || [])]);
      const partialSources = Object.keys(bySource).filter((s) => (coverageMeta[s] || {}).partial);
      const sc = score({ bySource, listed: [...listed], coverage, partialSources }, today);
      const importedScore = recs.map((r) => r.rec.imported).find((x) => Number.isInteger(x));
      const override = Number.isInteger(cur.override) ? cur.override : null;
      const display = override !== null ? override : Number.isInteger(cur.imported) ? cur.imported : importedScore != null ? importedScore : sc.score;
      const l2 = uniq((cur.l2 || []).filter((t) => L2[t]));
      const pro = cur.pro && cur.pro.status === 'verified' ? cur.pro : null;
      const p = {
        id: pid, anchors: allIds, n: clean(cur.n || autoName, 100), co: cur.co !== undefined ? clean(cur.co) : companies[0] ? clean(companies[0].co) : '',
        role: cur.role !== undefined ? clean(cur.role) : companies[0] ? clean(companies[0].role || '') : '',
        coSource: cur.co !== undefined ? 'You' : companies[0] ? (SOURCES[companies[0].src] || { name: 'Imported' }).name + (companies[0].asOf ? ' · ' + companies[0].asOf : '') : '',
        coConflict: cur.co === undefined && coConflict ? companies.map((x) => ({ co: x.co, role: x.role, source: (SOURCES[x.src] || { name: 'Imported' }).name, asOf: x.asOf })) : null,
        employment: cur.employment || [], l2, l1: uniq(l2.map((t) => L2[t])), tags: uniq(cur.tags || []), note: cur.note || '', context: cur.context || '',
        s: display, override, imported: Number.isInteger(cur.imported) ? cur.imported : importedScore ?? null, sc,
        quality: sc.quality, first: [sc.raw.first, ...named.map((x) => x.connected)].filter(validDay).sort()[0] || '', last: sc.raw.last,
        sources: uniq(recs.map((r) => r.doc.src)).sort(), streams: [...streams], records: uniq(recs.map((r) => r.rid)),
        ok: cur.ok !== false, pro, proPending: cur.pro && cur.pro.status === 'suggested' ? cur.pro : null,
        emails: (() => { const all = allIds.filter((i) => i.startsWith('e:')).map((i) => i.slice(2)); return all.filter((e) => !all.some((o) => o !== e && o.includes('.') && dotless(o) === e && !e.split('@')[0].includes('.'))); })(),
        domain: (allIds.find((i) => i.startsWith('e:') && !FREE_MAIL.test(i)) || '').split('@')[1] || '',
        suggest: [], dupe: false, unresolved: false, decided: cur.decided || null, notSame: cur.notSame || [],
      };
      people.push(p);
    }
    // possible duplicates: same name, different identity, not marked different
    const byName = new Map();
    for (const p of people) { const k = nameKey(p.n); if (!k || k === 'unnamed contact') continue; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(p); }
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      for (const p of group) {
        const others = group.filter((o) => o !== p && !p.notSame.includes(o.id) && !o.notSame.includes(p.id));
        if (others.length) {
          p.dupe = true; p.dupeWith = others.map((o) => o.id); p.unresolved = true;
          // corroborating evidence makes a match "likely"; it is still only a suggestion for the user to confirm
          p.likely = others.filter((o) => corroborates(p, o)).map((o) => o.id);
        }
      }
    }
    // suggestions that need confirmation
    const myDomains = new Set([...me.emails].filter((e) => !FREE_MAIL.test(e)).map((e) => e.split('@')[1]));
    for (const p of people) {
      if (p.domain && myDomains.has(p.domain) && !p.l2.includes('Colleagues')) p.suggest.push({ tag: 'Colleagues', why: 'Shares your work email domain (' + p.domain + ')' });
      if (p.coConflict) p.suggest.push({ field: 'company', why: 'Sources disagree on company' });
    }
    people.sort((a, b) => ((b.s ?? -1) - (a.s ?? -1)) || a.n.localeCompare(b.n));
    return people;
  }

  const compact = (s) => keystr(s).replace(/[^a-z0-9]/g, '').replace(/(inc|ltd|llc|corp|group|capital|security|labs?|pe)$/, '');
  function corroborates(a, b) {
    const ca = compact(a.co), cb = compact(b.co);
    if (ca && cb) return ca === cb || ca.startsWith(cb) || cb.startsWith(ca);
    const co = ca || cb, other = ca ? b : a;
    if (!co || co.length < 3) return false;
    return other.emails.some((e) => !FREE_MAIL.test(e) && compact(e.split('@')[1].split('.')[0]).includes(co.slice(0, 6)));
  }

  /* ---------- profile text ---------- */
  function story(p, today) {
    today = today || isoDay(new Date());
    const out = [];
    if (p.first) out.push(`First observed in ${p.first.slice(0, 4)}.`);
    const by = {};
    const months = (src) => {
      const set = new Set();
      const t = new Date(today + 'T00:00:00Z'); const yearStart = isoDay(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 11, 1))); // the current month and the 11 before it
      for (const [d, c] of Object.entries((p._bySource || {})[src] || {})) if (d >= yearStart && (src === 2 ? c[2] > 0 : c[0] + c[1] > 0)) set.add(d.slice(0, 7));
      return set.size;
    };
    if (p._bySource) for (const src of [3, 4, 6, 7, 2]) { const m = months(src); if (m) by[src] = m; }
    for (const [src, m] of Object.entries(by)) out.push(+src === 2 ? `You had small meetings in ${m} of the past 12 months.` : `You exchanged ${CHANNEL[src]} messages in ${m} of the past 12 months.`);
    if (!Object.keys(by).length && p.last) out.push(`Last direct exchange ${p.last}.`);
    if (!p.last && p.sources.length) out.push(`Listed in ${p.sources.map((s) => (SOURCES[s] || { name: 'an imported file' }).name).join(', ')}; no direct exchange observed.`);
    for (const e of p.employment || []) if (e.confirmed) out.push(`You confirmed you worked together at ${e.company}${e.from ? ' from ' + e.from : ''}${e.to ? ' to ' + e.to : ''}.`);
    if (p.context) out.push(p.context.endsWith('.') ? p.context : p.context + '.');
    return out.join(' ');
  }

  /* ---------- compact index for Claude ---------- */
  function indexRows(people) {
    return people.map((p) => ({
      id: p.id, n: p.n, co: p.co, role: p.role, s: p.s, q: p.quality, l2: p.l2, l1: p.l1, t: p.tags, first: p.first, last: p.last,
      src: p.sources.map((s) => (SOURCES[s] || { key: 'imported' }).key), ok: p.ok, rev: p.unresolved, ovr: p.override,
      pro: p.pro ? [p.pro.position, p.pro.company, ...(p.pro.roles || []).map((r) => 'Role: ' + r), ...(p.pro.industries || []).map((r) => 'Industry: ' + r)].filter(Boolean).join(' | ') : '',
      why: explainText(p.sc),
    }));
  }

  /* ---------- group export ---------- */
  function proTags(p, fields) {
    const r = p.pro; if (!r) return [];
    const f = fields || { position: true, roles: true, industries: true, location: true };
    return [
      ...(f.position && r.position ? ['Position: ' + String(r.position).replace(/\|/g, '/')] : []),
      ...(f.roles ? (r.roles || []).map((t) => 'Role: ' + t) : []),
      ...(f.industries ? (r.industries || []).map((t) => 'Industry: ' + t) : []),
      ...(f.location && r.location ? ['Location: ' + String(r.location).replace(/\|/g, '/')] : []),
    ];
  }
  function eligible(people, g) {
    const exTags = (g.excludeTags || []).map(keystr);
    return people.filter((p) => p.ok && !p.unresolved && Number.isInteger(p.s) && p.s >= (g.min || 0)
      && (g.kind === 'All' || !g.kind || p.l1.includes(g.kind))
      && !(g.block || []).includes(p.id) && !p.tags.some((t) => exTags.includes(keystr(t)))
      && !/@|\d{6}/.test(p.n) && p.n !== 'Unnamed contact');
  }
  function exportRows(people, g) {
    return eligible(people, g).map((p) => {
      const rel = g.level === 2 ? p.l2 : g.level === 1 ? p.l1 : [];
      const pro = g.pro ? proTags(p, g.proFields) : [];
      const company = g.pro && p.pro && p.pro.company ? p.pro.company : p.co;
      return [clean(p.n, 100), clean(company, 100), p.s, uniq([...rel, ...pro]).join('|')];
    }).sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
  }
  const csvSafe = (s) => /^[\s]*[=+@\-＝＋＠－\t\r]/.test(s) ? "'" + s : s;
  function csvText(rows) {
    return '﻿' + [['person', 'company', 'proximity', 'tags'], ...rows].map((r) => r.map((v) => '"' + csvSafe(String(v)).replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';
  }
  function parseCsv(text) {
    const rows = []; let row = [], s = '', inside = false;
    text = String(text).replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') { if (inside && text[i + 1] === '"') { s += '"'; i++; } else inside = !inside; }
      else if (!inside && c === ',') { row.push(s); s = ''; }
      else if (!inside && (c === '\n' || c === '\r')) { if (c === '\r' && text[i + 1] === '\n') i++; if (s || row.length) rows.push([...row, s]); row = []; s = ''; }
      else s += c;
    }
    if (inside) throw Error('Unclosed quoted field.');
    if (s || row.length) rows.push([...row, s]);
    return rows;
  }
  function parseGroupCsv(text) {
    const data = parseCsv(text); const head = (data.shift() || []).map((h) => h.trim().toLowerCase());
    if (JSON.stringify(head) !== '["person","company","proximity","tags"]') throw Error('Header must be person,company,proximity,tags.');
    const rows = [];
    data.forEach((r, i) => {
      if (r.length === 1 && !r[0].trim()) return;
      if (r.length !== 4 || !r[0].trim() || !/^\d{1,3}$/.test(r[2]) || +r[2] > 100) throw Error('Invalid row ' + (i + 2) + '.');
      const unq = (v) => v.replace(/^'(?=[=+@\-＝＋＠－])/, '');
      const tags = r[3].split('|').map((t) => clean(t, 80)).filter(Boolean);
      const hasL1 = tags.some((t) => t === 'Professional' || t === 'Personal'), hasL2 = tags.some((t) => L2[t]);
      if (hasL1 && hasL2) throw Error('Row ' + (i + 2) + ' mixes L1 and L2 tags.');
      if (/@|https?:/i.test(r[0] + r[1])) throw Error('Row ' + (i + 2) + ' contains an address or link.');
      rows.push({ n: clean(unq(r[0]), 100), co: clean(unq(r[1]), 100), s: +r[2], tags });
    });
    return rows;
  }
  function parseGroupFileName(name, groupName) {
    const base = String(name).split('/').pop();
    const m = base.match(/^Orbit--(.+)--(.+)\.csv$/i);
    if (!m) return null;
    if (groupName && keystr(m[1]) !== keystr(clean(groupName).replace(/[\\/:*?"<>|]/g, ' '))) return null;
    if (/\(\d+\)$/.test(m[2].trim())) return { duplicate: true, contributor: m[2].replace(/\s*\(\d+\)$/, '') };
    return { group: m[1], contributor: m[2] };
  }
  const fileName = (group, me) => `Orbit--${clean(group).replace(/[\\/:*?"<>|]/g, ' ')}--${clean(me).replace(/[\\/:*?"<>|]/g, ' ')}.csv`;
  function diffRows(prev, next) {
    const key = (r) => keystr(r[0]) + '|' + keystr(r[1]);
    const P = new Map((prev || []).map((r) => [key(r), r])), N = new Map(next.map((r) => [key(r), r]));
    return {
      added: next.filter((r) => !P.has(key(r))), removed: (prev || []).filter((r) => !N.has(key(r))),
      changed: next.filter((r) => P.has(key(r)) && JSON.stringify(P.get(key(r))) !== JSON.stringify(r)),
    };
  }

  /* ---------- explore ---------- */
  const STOP = new Set('who can introduce me to a an the in at of for with and or my someone somebody people person know knows does do is are find any partners partner'.split(' '));
  function terms(q) { return keystr(q).replace(/[^\p{L}\p{N}& ]/gu, ' ').split(' ').filter((t) => t && !STOP.has(t)); }
  /* criteria: { text, roles[], industries[], companies[], locations[], titles[] } — Claude or the page fills it */
  function explore(members, criteria, myPeople) {
    criteria = typeof criteria === 'string' ? { text: criteria } : (criteria || {});
    const groups = [...(criteria.titles || []), ...(criteria.roles || []), ...(criteria.industries || []), ...(criteria.companies || []), ...(criteria.locations || [])].map((x) => ({ label: x, toks: terms(x) })).filter((g) => g.toks.length);
    const free = terms(criteria.text || '').map((t) => ({ label: t, toks: [t] }));
    const wanted = groups.length ? groups : free;
    const rows = [];
    for (const m of members) for (const r of m.rows) {
      const hay = keystr([r.n, r.co, ...r.tags].join(' '));
      const met = [], missing = [];
      for (const w of wanted) (w.toks.every((t) => hay.includes(t)) ? met : missing).push(w.label);
      if (wanted.length && !met.length) continue;
      rows.push({ ...r, via: m.name, group: m.group, met, missing, partial: missing.length > 0 });
    }
    // group paths to the same person: confirmed = same name and same company
    const byPerson = new Map();
    for (const r of rows) { const k = nameKey(r.n) + '|' + keystr(r.co); if (!byPerson.has(k)) byPerson.set(k, { n: r.n, co: r.co, tags: [], paths: [], met: r.met, missing: r.missing, partial: r.partial }); const e = byPerson.get(k); e.paths.push({ via: r.via, group: r.group, s: r.s }); e.tags = uniq([...e.tags, ...r.tags]); if (r.met.length > e.met.length) { e.met = r.met; e.missing = r.missing; e.partial = r.partial; } }
    const out = [...byPerson.values()];
    const byName = new Map(); for (const e of out) { const k = nameKey(e.n); byName.set(k, (byName.get(k) || 0) + 1); }
    const mine = new Map((myPeople || []).map((p) => [nameKey(p.n) + '|' + keystr(p.co), p]));
    const mineName = new Map((myPeople || []).map((p) => [nameKey(p.n), p]));
    for (const e of out) {
      e.paths.sort((a, b) => b.s - a.s); e.best = e.paths[0].s;
      e.uncertain = byName.get(nameKey(e.n)) > 1; // same name, different companies: keep apart
      const d = mine.get(nameKey(e.n) + '|' + keystr(e.co)) || null; const dn = !d && mineName.get(nameKey(e.n));
      e.direct = d ? { id: d.id, s: d.s, sure: true } : dn ? { id: dn.id, s: dn.s, sure: false } : null;
    }
    out.sort((a, b) => (a.partial - b.partial) || (b.met.length - a.met.length) || (b.best - a.best) || (b.paths.length - a.paths.length));
    return out;
  }
  function introDraft(entry, path, myName) {
    const first = String(path.via).split(' ')[0];
    return `Hi ${first},\n\nWould you be comfortable introducing me to ${entry.n}${entry.co ? ' at ' + entry.co : ''}? Happy to send a short note you can forward, and no pressure if it isn't a good fit.\n\nThanks,\n${(myName || '').split(' ')[0]}`;
  }

  /* ---------- parsers (files) ----------
   * Each returns { records, window:{start,end}, notes:[] }. Only dates inside the window are kept.
   */
  function rec(src, key, n, extra) { return Object.assign({ src, key: keystr(key), n: clean(n), ids: [], days: {} }, extra || {}); }
  function bump(r, day, idx, n) { const c = r.days[day] || (r.days[day] = [0, 0, 0, 0, 0]); c[idx] += n || 1; }

  function parseLinkedIn(text, w, me, today, opts) {
    const rows = parseCsv(text); const start = rows.findIndex((r) => r.some((k) => /^first name$/i.test(k.trim())));
    if (start < 0) throw Error('Connections.csv header not found.');
    const head = rows[start].map((h) => keystr(h)); const get = (r, k) => (r[head.indexOf(k)] || '').trim();
    const out = [];
    for (const r of rows.slice(start + 1)) {
      const n = [get(r, 'first name'), get(r, 'last name')].filter(Boolean).join(' ');
      if (!n) continue;
      const url = get(r, 'url'), email = get(r, 'email address');
      const c = get(r, 'connected on'); const conn = c ? isoDay(new Date(c + ' 12:00 UTC')) : '';
      // a connection date is not an interaction, but the selected period is respected unless the user asks to include older contacts
      if (w.start && (!conn || conn < w.start) && !(opts && opts.includeUndated)) continue;
      if (conn && conn > w.end) continue;
      const x = rec(0, url || email || n, n, { co: get(r, 'company'), role: get(r, 'position'), connected: conn });
      x.ids = idsFor({ src: 0, key: x.key, emails: [email], url });
      out.push(x);
    }
    return { records: out, notes: ['Company and position are as of the export date.'] };
  }
  function parseGoogleCsv(text, w, opts) {
    if (w.start && !(opts && opts.includeUndated)) return { records: [], notes: ['Saved contacts have no dates, so they are only included with All history (or when you ask to include undated contacts).'] };
    const rows = parseCsv(text); const start = rows.findIndex((r) => r.some((k) => /^(first name|given name|name)$/i.test(k.trim())));
    if (start < 0) throw Error('Google Contacts header not found.');
    const head = rows[start].map((h) => keystr(h)); const get = (r, ...ks) => ks.map((k) => (r[head.indexOf(k)] || '').trim()).find(Boolean) || '';
    const emailCols = head.map((h, i) => /^e-?mail \d+ - value$/.test(h) ? i : -1).filter((i) => i >= 0);
    const phoneCols = head.map((h, i) => /^phone \d+ - value$/.test(h) ? i : -1).filter((i) => i >= 0);
    const out = [];
    rows.slice(start + 1).forEach((r, i) => {
      const emails = emailCols.flatMap((c) => String(r[c] || '').split(':::').map((s) => s.trim())).filter(Boolean);
      const phones = phoneCols.flatMap((c) => String(r[c] || '').split(':::').map((s) => s.trim())).filter(Boolean);
      const n = [get(r, 'first name', 'given name'), get(r, 'middle name', 'additional name'), get(r, 'last name', 'family name')].filter(Boolean).join(' ') || get(r, 'name') || emails[0] || '';
      if (!n) return;
      const x = rec(1, emails[0] || phones[0] || n + '#' + i, n, { co: get(r, 'organization name', 'organization 1 - name', 'company'), role: get(r, 'organization title', 'organization 1 - title', 'job title') });
      x.ids = idsFor({ src: 1, key: x.key, emails, phones });
      out.push(x);
    });
    return { records: out, notes: [] };
  }
  function parseVcards(text, src, w, opts) {
    if (w.start && !(opts && opts.includeUndated)) return { records: [], notes: ['Saved contacts have no dates, so they are only included with All history.'] };
    const out = [];
    const parts = String(text).replace(/\r?\n[ \t]/g, '').split(/BEGIN:VCARD/i).slice(1);
    parts.forEach((part, i) => {
      const all = (k) => [...part.matchAll(new RegExp('^(?:item\\d+\\.)?' + k + '(?:;[^:]*)?:(.*)$', 'gim'))].map((m) => m[1].trim());
      let n = all('FN')[0] || all('N')[0]?.split(';').filter(Boolean).reverse().join(' ') || '';
      const emails = all('EMAIL'), phones = all('TEL');
      n = n.replace(/\\,/g, ',');
      if (!n && !emails[0]) return;
      const x = rec(src, emails[0] || phones[0] || n + '#' + i, n || emails[0], { co: (all('ORG')[0] || '').split(';')[0].replace(/\\,/g, ','), role: (all('TITLE')[0] || '').replace(/\\,/g, ',') });
      x.ids = idsFor({ src, key: x.key, emails, phones });
      out.push(x);
    });
    return { records: out, notes: [] };
  }
  // meeting rules shared by ICS and the Calendar connector
  function meetingRecords(events, me, w, today, recordsMap) {
    const map = recordsMap || new Map();
    let counted = 0, invites = 0, skipped = 0;
    for (const ev of events) {
      if (!ev.day || ev.cancelled || ev.day > today || !inWindow(ev.day, w)) { skipped++; continue; }
      const people = ev.attendees.filter((a) => !a.resource && a.email);
      const mine = people.find((a) => a.self || me.isMe(a.email));
      if (!mine) { skipped++; continue; }
      if (mine.status === 'declined') { skipped++; continue; }
      const others = people.filter((a) => a !== mine && !me.isMe(a.email));
      if (!others.length) continue;
      const small = others.length <= 3;
      const iAccepted = mine.status === 'accepted' || (mine.organizer && mine.status !== 'declined' && mine.status !== 'tentative');
      for (const a of others) {
        if (a.status === 'declined' || AUTOMATED.test(a.email)) continue;
        const theyAccepted = a.status === 'accepted' || (a.organizer && a.status !== 'declined' && a.status !== 'tentative' && a.status !== 'needsAction');
        const key = normEmail(a.email); if (!key) continue;
        let r = map.get(key); if (!r) { r = rec(2, key, a.name || a.email); r.ids = idsFor({ src: 2, key, emails: [a.email] }); map.set(key, r); }
        if (!r.n || r.n.includes('@')) r.n = clean(a.name || r.n);
        if (small && iAccepted && theyAccepted) { bump(r, ev.day, 2); counted++; } else { bump(r, ev.day, 3); invites++; }
      }
    }
    return { map, counted, invites, skipped };
  }
  function parseIcs(text, w, me, today) {
    const evs = []; const seen = new Set();
    for (const part of String(text).replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1)) {
      const body = part.split('END:VEVENT')[0];
      const dt = body.match(/^DTSTART[^:]*:(\d{4})(\d\d)(\d\d)/m); if (!dt) continue;
      const uid = (body.match(/^UID:(.*)$/m) || [])[1] || ''; const rid = (body.match(/^RECURRENCE-ID[^:]*:(.*)$/m) || [])[1] || '';
      const day = dt.slice(1).join('-'); const k = uid + '|' + (rid || day); if (seen.has(k)) continue; seen.add(k);
      const org = ((body.match(/^ORGANIZER[^:]*:mailto:(.*)$/im) || [])[1] || '').trim();
      const attendees = body.split(/\r?\n/).filter((l) => /^ATTENDEE/i.test(l)).map((l) => ({
        email: ((l.match(/mailto:([^\s;]+)/i) || [])[1] || '').trim(), name: ((l.match(/;CN="?([^";:]+)/i) || [])[1] || '').trim(),
        status: ({ ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative', 'NEEDS-ACTION': 'needsAction' })[((l.match(/PARTSTAT=([A-Z-]+)/i) || [])[1] || '').toUpperCase()] || 'needsAction',
        resource: /CUTYPE=(RESOURCE|ROOM)/i.test(l),
      }));
      for (const a of attendees) if (org && normEmail(a.email) === normEmail(org)) a.organizer = true;
      evs.push({ day, cancelled: /^STATUS:CANCELLED/m.test(body), attendees });
    }
    const r = meetingRecords(evs, me, w, today);
    return { records: [...r.map.values()], notes: [`${r.counted} small accepted meeting entries, ${r.invites} invitation-only entries (no score credit).`] };
  }
  function addrList(h) { return [...String(h || '').matchAll(/(?:^|,)\s*(?:"?([^",<>]*)"?\s*)?<?([a-z0-9._%+!'\-]+@[a-z0-9.\-]+\.[a-z]{2,})>?/ig)].map((m) => ({ name: (m[1] || '').trim(), email: m[2] })); }
  // direct-mail rule shared by MBOX and the Gmail connector
  function mailRecords(msgs, me, w, today, recordsMap) {
    const map = recordsMap || new Map(); const seen = new Set(); let counted = 0, skipped = 0;
    for (const m of msgs) {
      if (!m.day || m.day > today || !inWindow(m.day, w) || (m.id && seen.has(m.id))) { skipped++; continue; }
      if (m.id) seen.add(m.id);
      if (m.bulk) { skipped++; continue; }
      const fromMe = me.isMe(m.from.email);
      const recips = [...m.to, ...m.cc].filter((a) => a.email);
      const others = recips.filter((a) => !me.isMe(a.email));
      if (fromMe) {
        if (!others.length || others.length > 3) { skipped++; continue; }
        for (const a of others) add(a, 0);
      } else {
        if (!recips.some((a) => me.isMe(a.email)) || recips.length > 4 || AUTOMATED.test(m.from.email)) { skipped++; continue; }
        add(m.from, 1);
      }
      counted++;
      function add(a, idx) {
        const key = normEmail(a.email); if (!key || AUTOMATED.test(a.email)) return;
        let r = map.get(key); if (!r) { r = rec(3, key, a.name || a.email); r.ids = idsFor({ src: 3, key, emails: [a.email] }); map.set(key, r); }
        if ((!r.n || r.n.includes('@')) && a.name) r.n = clean(a.name);
        bump(r, m.day, idx);
      }
    }
    return { map, counted, skipped };
  }
  function parseMbox(text, w, me, today) {
    if (!me.emails.size) throw Error('Add your email address under Your details first.');
    const msgs = [];
    for (const mail of String(text).split(/^From [^\n]*\n/gm)) {
      const h = mail.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ');
      const field = (k) => (h.match(new RegExp('^' + k + ': *(.*)$', 'im')) || [])[1] || '';
      if (!field('From')) continue;
      const from = addrList(field('From'))[0]; if (!from) continue;
      const d = new Date(field('Date'));
      msgs.push({ id: field('Message-ID'), day: isoDay(d), from, to: addrList(field('To')), cc: addrList(field('Cc')), bulk: !!(field('List-Unsubscribe') || field('List-Id') || /bulk|list|junk/i.test(field('Precedence'))) });
    }
    const r = mailRecords(msgs, me, w, today);
    return { records: [...r.map.values()], notes: [`${r.counted} direct messages counted; group, bulk and automated mail skipped.`] };
  }
  function chatRecords(src, fileKey, msgs, participants, me) {
    const names = uniq([...participants, ...msgs.map((m) => m.sender)]).filter(Boolean);
    if (names.length && !names.some((n) => me.isMe(n))) throw Error('Your display name was not found in this chat. Add the exact name you use in it under Your details.');
    const others = names.filter((n) => !me.isMe(n)); const group = others.length > 1;
    const map = new Map();
    for (const m of msgs) {
      const mine = me.isMe(m.sender);
      if (mine && group) continue;
      const n = mine ? others[0] : m.sender; if (!n) continue;
      const key = fileKey + '|' + nameKey(n);
      let r = map.get(key); if (!r) { r = rec(src, key, n); r.ids = idsFor({ src, key }); map.set(key, r); }
      bump(r, m.day, group ? 4 : mine ? 0 : 1);
    }
    return [...map.values()];
  }
  function parseWhatsApp(text, name, w, me, today) {
    const msgs = [];
    for (const line of String(text).replace(/[‎‏  ]/g, ' ').split(/\r?\n/)) {
      const m = line.trim().match(/^\[?(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})[, ]+\s*\d{1,2}:\d\d(?::\d\d)?\s*(?:[ap]\.?m\.?)?\]?\s*(?:-\s*)?([^:]{1,100}):/i);
      if (!m) continue;
      const [a, b] = me.us ? [m[2], m[1]] : [m[1], m[2]];
      const d = (m[3].length === 2 ? '20' : '') + m[3] + '-' + b.padStart(2, '0') + '-' + a.padStart(2, '0');
      if (validDay(d) && d <= today && inWindow(d, w)) msgs.push({ sender: m[4].trim(), day: d });
    }
    const fileKey = 'wa:' + nameKey(String(name).replace(/\.(txt|zip)$/i, '').replace(/^WhatsApp Chat (with|-)\s*/i, ''));
    return { records: chatRecords(4, fileKey, msgs, [], me), notes: [] };
  }
  function fixMeta(s) { try { return decodeURIComponent(escape(s)); } catch (e) { return s; } }
  function parseMetaJson(text, src, name, w, me, today) {
    const j = JSON.parse(text);
    const participants = (j.participants || []).map((p) => fixMeta(p.name || ''));
    const msgs = (j.messages || []).map((m) => ({ sender: fixMeta(m.sender_name || ''), day: isoDay(new Date(+m.timestamp_ms)) })).filter((m) => m.sender && validDay(m.day) && m.day <= today && inWindow(m.day, w));
    const fileKey = (src === 6 ? 'ig:' : 'fb:') + nameKey(String(name).replace(/\/?message_\d+\.json$/i, '').split('/').pop() || participants.join(' '));
    return { records: chatRecords(src, fileKey, msgs, participants, me), notes: [] };
  }
  function legacyImport(arr) {
    if (!Array.isArray(arr) || !arr.length) throw Error('Expected a Network Builder array.');
    const records = [], curated = {};
    for (const p of arr) {
      if (!p || typeof p.person !== 'string' || !p.person.trim()) throw Error('Invalid name in private file.');
      if (!(p.proximity === null || p.proximity === undefined || (Number.isInteger(p.proximity) && p.proximity >= 0 && p.proximity <= 100))) throw Error('Invalid score for ' + p.person + '.');
      const key = nameKey(p.person) + '|' + keystr(p.company || '');
      const r = rec(IMPORTED, key, p.person, { co: p.company || '', role: (p.professional && p.professional.position) || '', imported: Number.isInteger(p.proximity) ? p.proximity : null });
      r.ids = idsFor({ src: IMPORTED, key });
      records.push(r);
      const l2 = (p.tags || []).filter((t) => L2[t]);
      curated[pidOf(r.ids[0])] = { anchors: [r.ids[0]], l2, tags: [...(p.tags || []).filter((t) => !L2[t] && t !== 'Professional' && t !== 'Personal'), ...(p.privateTags || [])].map(String), note: String(p.notes || ''), ok: p.allowed !== false };
    }
    return { records, curated };
  }
  /* Original Orbit chat update: {"batch":[{name,company,role,signals:[{id,sent,received,days,group}]}]} */
  function legacyUpdate(batch, w, today) {
    if (!Array.isArray(batch)) throw Error('Expected a batch array.');
    const bySrc = {};
    for (const r of batch) {
      const n = clean(r.name); if (!n || /@|https?:/i.test(n)) throw Error('Invalid name in update.');
      for (const s of r.signals || []) {
        if (!Number.isInteger(s.id) || s.id < 0 || s.id > 7 || !Array.isArray(s.days)) throw Error('Invalid signal for ' + n + '.');
        const key = 'chat:' + nameKey(n) + '|' + keystr(r.company || '');
        const x = rec(s.id, key, n, { co: [0, 1, 5].includes(s.id) ? clean(r.company) : '', role: [0, 1, 5].includes(s.id) ? clean(r.role) : '' });
        x.ids = idsFor({ src: s.id, key });
        const days = uniq(s.days.filter((d) => validDay(d) && d <= today && inWindow(d, w)));
        const sent = Math.max(0, s.sent | 0), recv = Math.max(0, s.received | 0);
        days.forEach((d, i) => {
          if (s.id === 2) bump(x, d, 3);
          else if (s.group) bump(x, d, 4);
          else if (MESSAGING.includes(s.id)) { const c = x.days[d] || (x.days[d] = [0, 0, 0, 0, 0]); c[0] += Math.round(sent / days.length) || (i < sent ? 1 : 0); c[1] += Math.round(recv / days.length) || (i < recv ? 1 : 0); }
        });
        (bySrc[s.id] || (bySrc[s.id] = [])).push(x);
      }
    }
    return bySrc;
  }

  /* ---------- connector payload normalisers ---------- */
  function gmailMessages(payload) {
    const threads = (payload && (payload.threads || payload.thread ? payload.threads || [payload.thread] : payload.messages ? [{ messages: payload.messages }] : [])) || [];
    const out = [];
    for (const t of threads) for (const m of t.messages || []) {
      const names = new Map((m.addressDisplayNames || []).map((a) => [normEmail(a.emailAddress), a.displayName]));
      const mk = (e) => ({ email: e, name: names.get(normEmail(e)) || '' });
      const labels = m.labelIds || [];
      out.push({ id: m.id, threadId: m.threadId || t.id, day: m.date ? isoDay(new Date(m.date)) : m.internalDate ? isoDay(new Date(+m.internalDate)) : '',
        from: mk(m.sender || ''), to: (m.toRecipients || []).map(mk), cc: [...(m.ccRecipients || []), ...(m.bccRecipients || [])].map(mk),
        bulk: labels.some((l) => /CATEGORY_(PROMOTIONS|SOCIAL|FORUMS|UPDATES)|SPAM/.test(l)) && !labels.includes('SENT') });
    }
    return out;
  }
  function calendarEvents(payload) {
    return ((payload && payload.events) || []).map((e) => {
      const s = (e.start && (e.start.dateTime || e.start.date)) || '';
      return { id: e.id, day: s.slice(0, 10), cancelled: e.status === 'cancelled',
        attendees: (e.attendees || []).map((a) => ({ email: a.email || '', name: a.displayName || '', status: a.responseStatus || 'needsAction', self: !!a.self, organizer: !!a.organizer, resource: !!a.resource })) };
    });
  }


  /* ---------- curated edits (dashboard, chat and CLI share these) ----------
   * edit: { pid, op: 'set'|'merge'|'unmerge'|'notSame'|'later'|'pro'|'proDecision', fields, others }
   * state: { curated, links }. Returns the person ids whose curated data changed.
   */
  const CHUNKS = 32;
  const INDEX_PART = 400; // index rows per document, well under the 256 KiB limit
  const chunkOf = (pid) => 'c' + String(parseInt(hash(pid), 36) % CHUNKS).padStart(2, '0');
  function applyEdit(state, people, e, today) {
    today = today || isoDay(new Date());
    const find = (id) => people.find((x) => x.id === id);
    const p = find(e.pid); if (!p) throw Error('Unknown person ' + e.pid);
    const touch = (q) => { const c = state.curated[q.id] || (state.curated[q.id] = { anchors: [] }); c.anchors = uniq([...(c.anchors || []), ...q.anchors.slice(0, 4)]); return c; };
    const c = touch(p); const f = e.fields || {}; const changed = [p.id];
    const op = e.op || 'set';
    if (op === 'set') {
      for (const k of ['n', 'co', 'role']) if (k in f) { if (f[k] === null) delete c[k]; else c[k] = clean(f[k], 120); }
      for (const k of ['note', 'context']) if (k in f) c[k] = String(f[k] || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, 4000);
      if ('l2' in f) c.l2 = uniq((f.l2 || []).filter((t) => L2[t]));
      if ('tags' in f) c.tags = uniq((f.tags || []).map((t) => clean(t, 60)).filter(Boolean));
      if ('ok' in f) c.ok = !!f.ok;
      if ('override' in f) c.override = (f.override === null || f.override === '') ? null : Math.max(0, Math.min(100, Math.round(+f.override)));
      if ('employment' in f) c.employment = (f.employment || []).slice(0, 20).map((x) => ({ company: clean(x.company), role: clean(x.role || ''), from: clean(x.from || '', 10), to: clean(x.to || '', 10), confirmed: x.confirmed !== false }));
    } else if (op === 'notSame' || op === 'later') {
      for (const o of e.others || []) {
        const q = find(o); if (!q) continue; const oc = touch(q); changed.push(q.id);
        if (op === 'notSame') { c.notSame = uniq([...(c.notSame || []), q.id]); oc.notSame = uniq([...(oc.notSame || []), p.id]); }
        else { c.decided = 'later'; oc.decided = 'later'; }
      }
    } else if (op === 'merge') {
      state.links.merges = state.links.merges || [];
      for (const o of e.others || []) { const q = find(o); if (q) { state.links.merges.push([p.anchors[0], q.anchors[0], today, p.id, q.id]); const qc = state.curated[q.id]; if (qc) { for (const k of ['l2', 'tags']) c[k] = uniq([...(c[k] || []), ...(qc[k] || [])]); if (qc.note) c.note = [c.note, qc.note].filter(Boolean).join('\n'); } } }
      c.ok = c.ok === false ? false : c.ok; // merged records keep their sharing choice
    } else if (op === 'unmerge') {
      const ids = new Set(p.anchors);
      state.links.merges = (state.links.merges || []).filter((m) => !(ids.has(m[0]) || ids.has(m[1])));
    } else if (op === 'pro') {
      const srcs = (f.sources || []).filter((u) => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 8);
      c.pro = { status: f.status === 'verified' && srcs.length ? 'verified' : 'suggested', position: clean(f.position || ''), company: clean(f.company || ''), background: clean(f.background || '', 300),
        roles: uniq((f.roles || []).map((t) => clean(t, 40)).filter(Boolean)), industries: uniq((f.industries || []).map((t) => clean(t, 40)).filter(Boolean)), location: clean(f.location || '', 60), sources: srcs, checked: validDay(f.checked) ? f.checked : today };
    } else if (op === 'proDecision') {
      if (c.pro) c.pro.status = f.accept ? 'verified' : 'rejected';
    } else throw Error('Unknown edit ' + op);
    return uniq(changed);
  }

  /* ---------- archives and dispatch ---------- */
  const WANT = { 0: /(^|\/)connections\.csv$/i, 1: /\.(csv|vcf)$/i, 2: /\.ics$/i, 3: /\.mbox$/i, 4: /\.txt$/i, 5: /\.vcf$/i, 6: /message_\d+\.json$/i, 7: /message_\d+\.json$/i, 8: /\.json$/i };
  async function unzip(buf, src, limit = 150e6) {
    const v = new DataView(buf), u = (i) => v.getUint16(i, true), l = (i) => v.getUint32(i, true), t = new TextDecoder(); const out = []; let size = 0;
    let end = v.byteLength - 22; while (end >= 0 && end > v.byteLength - 65600 && l(end) !== 0x06054b50) end--;
    if (end < 0 || l(end) !== 0x06054b50) throw Error('This is not a readable ZIP. Extract it and select the files inside.');
    let pos = l(end + 16);
    for (let k = 0; k < u(end + 10); k++) {
      if (l(pos) !== 0x02014b50) throw Error('Unsupported ZIP layout. Extract it first.');
      const z = l(pos + 20), m = u(pos + 10), p = l(pos + 42), n = u(pos + 28); const name = t.decode(new Uint8Array(buf, pos + 46, n));
      const start = p + 30 + u(p + 26) + u(p + 28); pos += 46 + n + u(pos + 30) + u(pos + 32);
      if (name.includes('__MACOSX') || name.endsWith('/') || !(WANT[src] || /./).test(name)) continue;
      let bytes = new Uint8Array(buf.slice(start, start + z));
      if (m === 8) {
        if (typeof DecompressionStream === 'undefined') throw Error('This browser cannot open ZIP files. Extract the archive and select the files inside.');
        const chunks = []; const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        for (;;) { const { done, value } = await rd.read(); if (done) break; size += value.length; if (size > limit) throw Error('The extracted files are too large. Choose a smaller export.'); chunks.push(value); }
        bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      } else if (m !== 0) throw Error('Unsupported ZIP compression. Extract it first.');
      out.push([name, t.decode(bytes)]);
    }
    return out;
  }
  /* ctx: { window, owner (raw), today, includeUndated } → { records, notes } */
  function parseFile(src, name, text, ctx) {
    const w = ctx.window, me = owner(ctx.owner), today = ctx.today || isoDay(new Date());
    text = String(text).replace(/^﻿/, '');
    if (src === 0) return parseLinkedIn(text, w, me, today, ctx);
    if (src === 1) return /BEGIN:VCARD/i.test(text) ? parseVcards(text, 1, w, ctx) : parseGoogleCsv(text, w, ctx);
    if (src === 5) return parseVcards(text, 5, w, ctx);
    if (src === 2) return parseIcs(text, w, me, today);
    if (src === 3) return parseMbox(text, w, me, today);
    if (src === 4) return parseWhatsApp(text, name, w, me, today);
    if (src === 6 || src === 7) return parseMetaJson(text, src, name, w, me, today);
    throw Error('Unknown source.');
  }
  function streamFor(src, name, account) {
    const S = SOURCES[src] || { key: 'imported' };
    if (account) return S.key + ':' + keystr(account);
    if (src === 0) return 'linkedin:file'; // a newer connections export replaces the older one
    // every other file is its own stream; streams of one source combine by the daily maximum, so overlapping exports never double count
    return S.key + ':' + hash(keystr(String(name).replace(/\/?message_\d+\.json$/i, '').replace(/\s*\(\d+\)(?=\.[a-z]+$)/i, '')));
  }

  const api = {
    unzip, parseFile, streamFor, applyEdit, chunkOf, CHUNKS, INDEX_PART,
    SCORE_VERSION, SCHEMA, SOURCES, IMPORTED, CHANNEL, L2, SUGGESTED_PRIVATE_TAGS, ROLE_TAGS, INDUSTRY_TAGS, WEIGHTS, FREE_MAIL, AUTOMATED,
    isoDay, validDay, addDays, keystr, nameKey, clean, normEmail, dotless, normPhone, normUrl, hash, segment, owner,
    bounds, rangeText, inWindow, quarterOf, quarterRange, monthWindows, mergeIntervals, overlapDays, subtractInterval,
    applyRecords, docId, idsFor, pidOf, score, explainText, buildNetwork, story, indexRows,
    proTags, eligible, exportRows, csvText, parseCsv, parseGroupCsv, parseGroupFileName, fileName, diffRows, explore, terms, introDraft,
    parseLinkedIn, parseGoogleCsv, parseVcards, parseIcs, parseMbox, parseWhatsApp, parseMetaJson, legacyImport, legacyUpdate,
    meetingRecords, mailRecords, gmailMessages, calendarEvents,
  };
  // aggregate per-source days onto people so story() can count months (kept off the index)
  api.attachDays = function (people, obs) {
    const byRid = new Map();
    // one record can span several quarter documents, so collect every part
    for (const doc of obs) if (doc && doc.recs) for (const [k, r] of Object.entries(doc.recs)) { const rid = doc.stream + '|' + k; if (!byRid.has(rid)) byRid.set(rid, []); byRid.get(rid).push({ src: doc.src, d: r.d || {} }); }
    for (const p of people) {
      const by = {};
      for (const rid of new Set(p.records)) for (const x of byRid.get(rid) || []) { const into = by[x.src] || (by[x.src] = {}); for (const [d, c] of Object.entries(x.d)) { const q = into[d] || [0, 0, 0, 0, 0]; into[d] = q.map((v, i) => Math.max(v, c[i] || 0)); } }
      Object.defineProperty(p, '_bySource', { value: by, enumerable: false, configurable: true });
    }
    return people;
  };
  root.OrbitEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
