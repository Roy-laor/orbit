/* Orbit dashboard · runs as a published Artifact (live: private database + connectors)
 * or as a local file (offline: this browser's storage + file handoff).
 * All processing happens here or in Claude's chat; nothing is sent anywhere else.
 */
(function () {
  'use strict';
  const E = window.OrbitEngine;
  const today = () => E.isoDay(new Date());
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeUrl = (u) => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const withTimeout = (p, ms, v) => Promise.race([p, sleep(ms).then(() => v)]);
  const fmt = (n) => Number(n || 0).toLocaleString();
  const PERIOD_LIST = [['90', 'Last 90 days'], ['1', 'Last year'], ['3', 'Last 3 years'], ['5', 'Last 5 years'], ['all', 'All available history'], ['custom', 'Custom range']];
  const PERIODS = Object.fromEntries(PERIOD_LIST);
  const MEMBER_PART = 2000;
  const DRIVE = 'Google Drive', GMAIL = 'Gmail', CAL = 'Google Calendar';
  const FOLDER = 'application/vnd.google-apps.folder';

  /* ================= storage ================= */
  const Store = {
    mode: 'memory', db: null, idb: null, mem: new Map(),
    async open() {
      const c = window.claude;
      if (c && typeof c.use === 'function') {
        const db = await withTimeout(c.use('db').catch(() => null), 20000, null);
        if (db) { this.db = db; this.mode = 'live'; return; }
      }
      try { this.idb = await new Promise((res, rej) => { const r = indexedDB.open('orbit', 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); this.mode = 'browser'; }
      catch { this.mode = 'memory'; }
    },
    tx(mode) { return this.idb.transaction('docs', mode).objectStore('docs'); },
    req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
    async all(col) {
      if (this.mode === 'live') {
        const out = []; let snap = await this.db.collection(col).limit(1000).get();
        for (;;) {
          for (const d of snap.docs) out.push([d.id, strip(d.data())]);
          if (snap.docs.length < 1000) break;
          const last = snap.docs[snap.docs.length - 1].id;
          snap = await this.db.collection(col).where('_id', '>', last).orderBy('_id').limit(1000).get();
        }
        return out;
      }
      if (this.mode === 'browser') {
        const range = IDBKeyRange.bound(col + '/', col + '/￿');
        const [keys, vals] = await Promise.all([this.req(this.tx('readonly').getAllKeys(range)), this.req(this.tx('readonly').getAll(range))]);
        return keys.map((k, i) => [k.slice(col.length + 1), vals[i]]);
      }
      return [...this.mem].filter(([k]) => k.startsWith(col + '/')).map(([k, v]) => [k.slice(col.length + 1), v]);
    },
    async get(col, id) {
      if (this.mode === 'live') { const s = await this.db.doc(col + '/' + id).get(); return s.exists ? strip(s.data()) : null; }
      if (this.mode === 'browser') return (await this.req(this.tx('readonly').get(col + '/' + id))) || null;
      return this.mem.get(col + '/' + id) || null;
    },
    async set(col, id, data) {
      if (this.mode === 'live') return this.db.doc(col + '/' + id).set(Object.assign({}, data, { _id: id }));
      if (this.mode === 'browser') return this.req(this.tx('readwrite').put(JSON.parse(JSON.stringify(data)), col + '/' + id));
      this.mem.set(col + '/' + id, JSON.parse(JSON.stringify(data)));
    },
    async del(col, id) {
      if (this.mode === 'live') return this.db.doc(col + '/' + id).delete();
      if (this.mode === 'browser') return this.req(this.tx('readwrite').delete(col + '/' + id));
      this.mem.delete(col + '/' + id);
    },
    // a few documents at a time; each document is written once per call
    async many(list) {
      let i = 0; const errs = [];
      const work = async () => { while (i < list.length) { const [op, col, id, data] = list[i++]; try { if (op === 'set') await this.set(col, id, data); else await this.del(col, id); } catch (e) { errs.push(e); } } };
      await Promise.all([work(), work(), work(), work()]);
      if (errs.length) throw errs[0];
    },
  };
  function strip(x) { if (!x) return x; const o = Object.assign({}, x); delete o._id; return o; }

  /* ================= state ================= */
  const S = {
    state: null, links: null, obs: {}, curated: {}, groups: {}, members: {}, people: [], byId: new Map(),
    tab: 'overview', view: 'list', sel: null, f: { q: '', kind: 'All', min: 0, tag: '', src: '', review: false, page: 0, sort: 'score' },
    mcp: null, tools: {}, verified: {}, sample: null, downloads: null, scan: null, explore: { q: '', results: null, busy: false, group: '' },
    lastBuild: '', notes: {}, inboxBusy: false,
  };
  const blankState = () => ({ v: 1, owner: { name: '', email: '', aliases: '', us: false }, period: '', customStart: '', customEnd: '', scans: {}, indexHash: {}, inbox: [], created: today() });

  async function loadAll() {
    S.state = Object.assign(blankState(), (await Store.get('meta', 'state')) || {});
    S.links = Object.assign({ merges: [], splits: [] }, (await Store.get('meta', 'links')) || {});
    written.state = stable(S.state); written.links = stable(S.links);
    const [obs, cur, groups, members] = await Promise.all(['obs', 'curated', 'groups', 'members'].map((c) => Store.all(c)));
    S.obs = Object.fromEntries(obs);
    S.curated = {}; for (const [, d] of cur) Object.assign(S.curated, (d && d.people) || {});
    S.groups = Object.fromEntries(groups);
    S.members = {};
    for (const [id, d] of members) { const k = id.replace(/__\d+$/, ''); const m = S.members[k] || (S.members[k] = { group: d.group, contributor: d.contributor, synced: d.synced, fileId: d.fileId, rows: [] }); m.rows.push(...(d.rows || [])); }
  }
  // remember what this page last wrote, so changes Claude makes while the page is open are picked up, not overwritten
  const stable = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((o, key) => { if (key !== '_id') o[key] = v[key]; return o; }, {}) : v));
  const written = {};
  const saveState = () => { written.state = stable(S.state); return Store.set('meta', 'state', S.state); };
  const saveLinks = () => { written.links = stable(S.links); return Store.set('meta', 'links', S.links); };
  async function saveObs(ids) { await Store.many([...new Set(ids)].map((id) => (S.obs[id] ? ['set', 'obs', id, S.obs[id]] : ['del', 'obs', id]))); for (const id of ids) if (!S.obs[id]) delete S.obs[id]; }
  async function saveCurated(pids) {
    const chunks = new Set(pids.map(E.chunkOf));
    await Store.many([...chunks].map((c) => { const people = {}; for (const [pid, v] of Object.entries(S.curated)) if (E.chunkOf(pid) === c) people[pid] = v; return ['set', 'curated', c, { people }]; }));
  }
  const coverageMeta = () => { const o = {}; for (const [k, s] of Object.entries(S.state.scans || {})) o[k] = { cover: s.cover || [], partial: !!s.partial }; return o; };
  const win = () => E.bounds(S.state.period, S.state.customStart, S.state.customEnd, today());
  const me = () => E.owner(S.state.owner);
  const ready = () => !!(S.state.owner.email && win());

  function rebuild() {
    const obs = Object.values(S.obs).filter(Boolean);
    S.people = E.buildNetwork({ obs, curated: S.curated, links: S.links, ownerInfo: S.state.owner, today: today(), coverageMeta: coverageMeta() });
    E.attachDays(S.people, obs);
    S.byId = new Map(S.people.map((p) => [p.id, p]));
    if (S.sel && !S.byId.has(S.sel)) S.sel = null;
    scheduleIndex();
  }
  let indexTimer = null;
  function scheduleIndex() { clearTimeout(indexTimer); indexTimer = setTimeout(() => writeIndex().catch((e) => console.warn('index', e)), 2500); }
  // compact index so Claude can answer questions in chat without reading the raw evidence
  async function writeIndex() {
    if (Store.mode === 'memory') return;
    const rows = E.indexRows(S.people); const N = E.INDEX_PART; const ops = []; const next = {};
    for (let i = 0; i * N < Math.max(rows.length, 1); i++) {
      const id = 'i' + String(i).padStart(2, '0'); const doc = { v: 1, part: i, of: Math.ceil(rows.length / N) || 1, rows: rows.slice(i * N, (i + 1) * N) };
      const h = E.hash(JSON.stringify(doc)); next[id] = h;
      if ((S.state.indexHash || {})[id] !== h) ops.push(['set', 'index', id, Object.assign({ built: today() }, doc)]);
    }
    for (const id of Object.keys(S.state.indexHash || {})) if (!next[id]) ops.push(['del', 'index', id]);
    if (!ops.length) return;
    await Store.many(ops); S.state.indexHash = next; await saveState();
  }

  /* ================= edits (page, Claude's inbox, offline updates) ================= */
  async function edit(e, quiet) {
    const changed = E.applyEdit({ curated: S.curated, links: S.links }, S.people, e, today());
    if (e.op === 'merge' || e.op === 'unmerge') await saveLinks();
    await saveCurated(changed); rebuild();
    if (!quiet) { render(); }
    return changed;
  }
  async function applyOps(ops, from) {
    let ok = 0; const failed = [];
    for (const o of ops || []) {
      try {
        if (!o || typeof o !== 'object') throw Error('Not an edit');
        const e = { pid: String(o.pid || ''), op: o.op || 'set', fields: o.fields || {}, others: (o.others || []).map(String) };
        if (from === 'claude' && e.op === 'pro') e.fields = Object.assign({}, e.fields, { status: 'suggested' }); // the user confirms suggestions on the page
        if (from === 'claude' && e.op === 'proDecision') throw Error('Only you can accept a suggestion');
        E.applyEdit({ curated: S.curated, links: S.links }, S.people, e, today()); ok++;
      } catch (err) { failed.push(String(err.message || err).slice(0, 120)); }
    }
    return { ok, failed };
  }
  async function processInbox(docs) {
    if (S.inboxBusy || !docs.length) return; S.inboxBusy = true;
    try {
      await loadAll(); rebuild(); // start from what is stored now, including anything else Claude changed
      const log = [];
      for (const [id, d] of docs) {
        const r = await applyOps((d && d.ops) || [], 'claude');
        log.push({ id, at: today(), note: E.clean((d && d.note) || '', 160), ok: r.ok, failed: r.failed.slice(0, 5) });
      }
      await saveLinks(); await saveCurated(Object.keys(S.curated));
      await Store.many(docs.map(([id]) => ['del', 'edits', id]));
      S.state.inbox = [...log, ...(S.state.inbox || [])].slice(0, 20); await saveState();
      rebuild(); render();
      const n = log.reduce((s, x) => s + x.ok, 0), bad = log.reduce((s, x) => s + x.failed.length, 0);
      toast(`Applied ${n} change${n === 1 ? '' : 's'} from Claude${bad ? ` · ${bad} skipped` : ''}.`);
    } finally { S.inboxBusy = false; }
  }
  function watchInbox() {
    if (Store.mode !== 'live') return;
    try { Store.db.collection('edits').onSnapshot((snap) => { const docs = snap.docs.map((d) => [d.id, strip(d.data())]); if (docs.length) processInbox(docs); }, () => {}); } catch (e) { console.warn(e); }
    // settings Claude changes in chat (time range, details, group settings) take effect without a reload
    const adopt = (name, apply) => (snap) => {
      if (!snap.exists || snap.metadata.hasPendingWrites || snap.metadata.fromCache) return;
      const d = strip(snap.data()); const j = stable(d);
      if (j === written[name] || j === stable(name === 'state' ? S.state : S.links)) return;
      written[name] = j; apply(d); rebuild(); render();
    };
    try {
      Store.db.doc('meta/state').onSnapshot(adopt('state', (d) => { S.state = Object.assign(blankState(), JSON.parse(JSON.stringify(d))); }), () => {});
      Store.db.doc('meta/links').onSnapshot(adopt('links', (d) => { S.links = Object.assign({ merges: [], splits: [] }, JSON.parse(JSON.stringify(d))); }), () => {});
      Store.db.collection('groups').onSnapshot((snap) => {
        let changed = false;
        for (const ch of snap.docChanges()) {
          const d = ch.doc; if (d.metadata.hasPendingWrites) continue;
          if (ch.type === 'removed') { if (S.groups[d.id]) { delete S.groups[d.id]; changed = true; } continue; }
          const body = strip(d.data()); if (stable(body) !== stable(S.groups[d.id] || null)) { S.groups[d.id] = JSON.parse(JSON.stringify(body)); changed = true; }
        }
        if (changed && S.tab === 'orbit') render();
      }, () => {});
    } catch (e) { console.warn(e); }
  }

  /* ================= capabilities ================= */
  async function lightUp() {
    const c = window.claude; if (!c || typeof c.use !== 'function') return;
    c.use('mcp').then(async (m) => { if (!m) return; S.mcp = m; try { const r = await m.listTools(); for (const s of r.servers || []) S.tools[s.server] = s; } catch (e) { console.warn(e); } render(); }).catch(() => {});
    c.use('sample').then((s) => { S.sample = s; render(); }).catch(() => {});
    c.use('downloads').then((d) => { S.downloads = d; }).catch(() => {});
  }
  function serverStatus(name) {
    if (!S.mcp) return { label: 'Needs the live dashboard', cls: '' };
    if (S.verified[name]) return { label: 'Verified', cls: 'good' };
    const s = S.tools[name];
    if (!s) return { label: 'Not connected', cls: 'warn' };
    if (s.authStatus === 'needs_reauth') return { label: 'Reconnect needed', cls: 'bad' };
    return { label: 'Connected', cls: 'acc' };
  }
  async function call(server, tool, input) {
    try { const r = await S.mcp.callTool(server, tool, input, { cache: false }); S.verified[server] = true; return r.payload; }
    catch (e) {
      if (e && e.retryable) { await sleep(Math.min(60000, e.retryAfterMs || 2000 + Math.random() * 2000)); const r = await S.mcp.callTool(server, tool, input, { cache: false }); S.verified[server] = true; return r.payload; }
      throw e;
    }
  }
  function mcpMessage(e, server) {
    const code = e && e.code;
    if (code === 'server_not_connected') return `${server} is not connected. Connect it in claude.ai Settings → Connectors, then try again.`;
    if (code === 'needs_reauth') return `Reconnect ${server} in claude.ai Settings → Connectors, then try again.`;
    if (code === 'approval_required' || code === 'not_granted' || code === 'denied') return `${server} access was not approved. Use the artifact's Permissions menu to allow it, then try again.`;
    if (code === 'not_in_manifest') return `This copy of Orbit is not allowed to use that ${server} action. Ask Claude to republish Orbit.`;
    if (code === 'response_too_large') return 'The answer was too large. Orbit will use smaller pages next time.';
    if (code === 'server_unavailable') return `${server} did not answer. Your progress is saved; try Resume in a minute.`;
    return (e && e.message ? String(e.message).slice(0, 200) : 'Something went wrong.') + '';
  }

  /* ================= files ================= */
  async function saveFile(filename, data, type) {
    if (S.downloads) { try { await S.downloads.save({ filename, data }); return true; } catch (e) { if (e && e.code === 'cancelled') return false; } }
    try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: type || 'application/octet-stream' })); a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); return true; }
    catch { toast('This view cannot save files. Open Orbit in a browser tab to save it.'); return false; }
  }
  async function readPicked(files, src) {
    const out = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) out.push(...(await E.unzip(await f.arrayBuffer(), src)));
      else out.push([f.webkitRelativePath || f.name, await f.text()]);
    }
    return out;
  }

  /* ================= imports ================= */
  async function importFiles(src, files, includeUndated) {
    const w = win(); if (!w) throw Error('Choose a time range first.');
    const notes = [], errors = [], changed = [];
    const list = await readPicked(files, src);
    if (!list.length) throw Error('No usable files found. Check that you chose the right export.');
    for (const [name, text] of list) {
      try {
        if (src === 8) { await importLegacy(text, notes); continue; }
        const r = E.parseFile(src, name, text, { window: w, owner: S.state.owner, today: today(), includeUndated });
        notes.push(...r.notes);
        changed.push(...E.applyRecords(S.obs, src, E.streamFor(src, name), w, r.records, { today: today() }));
        const sc = S.state.scans[src] || (S.state.scans[src] = { cover: [], partial: false });
        const days = r.records.flatMap((x) => Object.keys(x.days || {})).sort();
        if (days.length) sc.cover = E.mergeIntervals([...(sc.cover || []), [w.start || days[0], w.end]]);
        sc.last = today(); sc.route = 'file'; sc.files = (sc.files || 0) + 1;
        notes.push(`${E.clean(name.split('/').pop(), 60)}: ${fmt(r.records.length)} contacts`);
      } catch (e) { errors.push(`${E.clean(name.split('/').pop(), 60)}: ${e.message}`); }
    }
    await saveObs(changed); await saveState(); rebuild();
    return { notes, errors };
  }
  async function importLegacy(text, notes) {
    const data = JSON.parse(text);
    if (Array.isArray(data)) {
      const { records, curated } = E.legacyImport(data);
      const changed = E.applyRecords(S.obs, 8, 'imported:' + E.hash(text.slice(0, 2000)), { start: '', end: today() }, records, { today: today() });
      for (const [pid, c] of Object.entries(curated)) S.curated[pid] = Object.assign({}, c, S.curated[pid] || {});
      await saveObs(changed); await saveCurated(Object.keys(curated));
      notes.push(`Imported ${fmt(records.length)} people with their saved scores and tags.`);
    } else if (data && Array.isArray(data.batch)) {
      const w = win(); const bySrc = E.legacyUpdate(data.batch, w, today()); const changed = [];
      for (const [src, recs] of Object.entries(bySrc)) changed.push(...E.applyRecords(S.obs, +src, E.SOURCES[src].key + ':chat-' + E.hash(text.slice(0, 2000)), w, recs, { today: today() }));
      await saveObs(changed); notes.push('Applied the update from chat.');
    } else if (data && Array.isArray(data.edits)) {
      const r = await applyOps(data.edits, 'claude'); await saveLinks(); await saveCurated(Object.keys(S.curated));
      notes.push(`Applied ${r.ok} edits${r.failed.length ? `, skipped ${r.failed.length}` : ''}.`);
    } else if (data && data.orbitBackup) { await restore(data); notes.push('Backup restored.'); }
    else throw Error('This JSON file is not an Orbit file.');
  }

  /* ================= connector scans ================= */
  const slash = (d) => d.replace(/-/g, '/');
  const covered = (cover, w) => (cover || []).some(([a, b]) => a <= w.start && b >= w.end);
  async function scan(src) {
    if (S.scan) return;
    const w = win(); if (!w) return toast('Choose a time range first.');
    const owner = me(); if (!owner.emails.size) return toast('Add your email address first.');
    const server = src === 3 ? GMAIL : CAL; const account = E.keystr(S.state.owner.email);
    const sc = S.state.scans[src] || (S.state.scans[src] = { cover: [], partial: false });
    const earliest = src === 3 ? '2004-04-01' : '2006-04-01';
    const windows = E.monthWindows(w, earliest).reverse().filter((x) => !covered(sc.cover, x) || x.end >= E.addDays(today(), -2));
    S.scan = { src, done: 0, total: windows.length, stop: false, msg: '', found: 0 };
    sc.partial = true; await saveState(); render();
    const stream = E.streamFor(src, '', account);
    let pageSize = src === 3 ? 50 : 250, sinceBuild = 0;
    try {
      for (const x of windows) {
        if (S.scan.stop) break;
        let items = []; let token = '';
        do {
          if (src === 3) {
            const q = `after:${slash(x.start)} before:${slash(E.addDays(x.end, 1))} -category:promotions -category:social -category:forums -in:chats`;
            let res;
            try { res = await call(GMAIL, 'search_threads', Object.assign({ query: q, pageSize, view: 'THREAD_VIEW_METADATA_ONLY' }, token ? { pageToken: token } : {})); }
            catch (e) { if (e && e.code === 'response_too_large' && pageSize > 10) { pageSize = 10; continue; } throw e; }
            for (const t of (res && res.threads) || []) {
              if ((t.messageCount || 0) > (t.messages || []).length) { const full = await call(GMAIL, 'get_thread', { threadId: t.id, messageFormat: 'METADATA_ONLY' }); items.push(...E.gmailMessages(full && (full.messages || full.thread) ? full : { messages: [] })); }
              else items.push(...E.gmailMessages({ threads: [t] }));
            }
            token = (res && res.nextPageToken) || '';
          } else {
            const res = await call(CAL, 'list_events', Object.assign({ startTime: x.start + 'T00:00:00', endTime: E.addDays(x.end, 1) + 'T00:00:00', pageSize, orderBy: 'startTime' }, token ? { pageToken: token } : {}));
            items.push(...E.calendarEvents(res)); token = (res && res.nextPageToken) || '';
          }
        } while (token && !S.scan.stop);
        if (S.scan.stop) break;
        const r = src === 3 ? E.mailRecords(items, owner, x, today()) : E.meetingRecords(items, owner, x, today());
        const changed = E.applyRecords(S.obs, src, stream, x, [...r.map.values()], { today: today() });
        await saveObs(changed);
        sc.cover = E.mergeIntervals([...(sc.cover || []), [x.start, x.end]]); sc.last = today(); sc.route = 'connector'; sc.account = account;
        S.scan.done++; S.scan.found += r.map.size; await saveState();
        if (++sinceBuild >= 6) { sinceBuild = 0; rebuild(); }
        renderScan();
      }
      const all = E.monthWindows(w, earliest).every((x) => covered(sc.cover, x));
      sc.partial = !all; await saveState();
      S.notes[src] = S.scan.stop ? 'Paused. Your progress is saved; choose Resume to continue.' : 'Scan complete.';
    } catch (e) {
      S.notes[src] = mcpMessage(e, server) + ' Progress so far is saved.';
      if (e && (e.code === 'server_not_connected' || e.code === 'needs_reauth')) S.verified[server] = false;
    } finally { S.scan = null; rebuild(); render(); }
  }
  function renderScan() {
    const el = $('#scanProgress'); if (!el || !S.scan) return;
    const pct = S.scan.total ? Math.round((S.scan.done / S.scan.total) * 100) : 0;
    el.innerHTML = `<div class="progress"><div style="width:${pct}%"></div></div><small>${S.scan.done} of ${S.scan.total} months scanned · newest first</small>`;
  }

  /* ================= Drive groups ================= */
  const folderUrl = (id) => 'https://drive.google.com/drive/folders/' + encodeURIComponent(id);
  const fileList = (p) => (p && (p.files || p.items || p.results)) || [];
  const titleOf = (f) => f.title || f.name || '';
  function b64text(p) {
    const s = typeof p === 'string' ? p : (p && (p.content || p.base64Content || p.data || p.contents)) || '';
    try { const bin = atob(String(s).replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))); } catch { return String(s); }
  }
  const gid = (name) => 'g' + E.hash(E.keystr(name) + '|' + Date.now());
  const myName = () => S.state.owner.name || S.state.owner.email.split('@')[0];

  async function createGroup(name, emails) {
    const g = { id: gid(name), name: E.clean(name, 60), role: 'owner', created: today(), members: [], settings: { min: 0, kind: 'All', level: 0, pro: false, excludeTags: ['Current customer'], block: [] }, published: null };
    const folder = await call(DRIVE, 'create_file', { title: 'Orbit – ' + g.name, contentMimeType: FOLDER });
    g.folderId = folder.id;
    const mine = await call(DRIVE, 'create_file', { title: myName(), contentMimeType: FOLDER, parentId: g.folderId });
    g.myFolderId = mine.id;
    S.groups[g.id] = g; await Store.set('groups', g.id, g);
    for (const e of emails) await addMember(g, e);
    return g;
  }
  async function addMember(g, email) {
    const name = email.split('@')[0];
    const sub = await call(DRIVE, 'create_file', { title: name, contentMimeType: FOLDER, parentId: g.folderId });
    const m = { email, name, folderId: sub.id, shared: false };
    g.members.push(m); await Store.set('groups', g.id, g);
    await call(DRIVE, 'share_file', { fileId: g.folderId, emailAddress: email, role: 'reader' });
    await call(DRIVE, 'share_file', { fileId: sub.id, emailAddress: email, role: 'writer' });
    m.shared = true; await Store.set('groups', g.id, g);
  }
  async function checkAccess(g) {
    const p = await call(DRIVE, 'get_file_permissions', { fileId: g.folderId });
    const perms = (p && (p.permissions || p.items)) || [];
    const allowed = new Set([E.keystr(S.state.owner.email), ...g.members.map((m) => E.keystr(m.email))]);
    const odd = perms.filter((x) => (x.type && x.type !== 'user') || (x.emailAddress && !allowed.has(E.keystr(x.emailAddress))));
    g.checked = { at: today(), count: perms.length, odd: odd.map((x) => x.emailAddress || x.type || 'link') };
    await Store.set('groups', g.id, g); return g.checked;
  }
  async function joinGroup(link, name) {
    const m = String(link).match(/folders\/([A-Za-z0-9_-]{10,})/) || String(link).match(/^([A-Za-z0-9_-]{20,})$/);
    if (!m) throw Error('Paste the folder link from the invitation email.');
    const folderId = m[1];
    const res = await call(DRIVE, 'search_files', { query: `parentId = '${folderId}' and mimeType = '${FOLDER}'`, pageSize: 100, excludeContentSnippets: true });
    const subs = fileList(res);
    if (!subs.length) throw Error('Orbit could not see that folder. Check that the invitation reached this Google account.');
    const g = { id: gid(name), name: E.clean(name, 60) || 'Group', role: 'member', folderId, subs: subs.map((f) => ({ id: f.id, title: titleOf(f) })), myFolderId: '', members: [], settings: { min: 0, kind: 'All', level: 0, pro: false, excludeTags: ['Current customer'], block: [] }, published: null, created: today() };
    const guess = g.subs.find((f) => E.keystr(f.title) === E.keystr(myName()) || E.keystr(f.title) === E.keystr(S.state.owner.email.split('@')[0]));
    if (guess) g.myFolderId = guess.id;
    S.groups[g.id] = g; await Store.set('groups', g.id, g); return g;
  }
  async function publish(g, rows) {
    if (!g.myFolderId) throw Error('Choose your folder in this group first.');
    const title = E.fileName(g.name, myName());
    const file = await call(DRIVE, 'create_file', { title, parentId: g.myFolderId, textContent: E.csvText(rows), contentMimeType: 'text/csv', disableConversionToGoogleType: true });
    const old = g.published && g.published.fileId;
    g.published = { fileId: file.id, at: today(), rows, count: rows.length, title };
    await Store.set('groups', g.id, g);
    if (old && old !== file.id) { try { await call(DRIVE, 'trash_file', { fileId: old }); } catch (e) { toast('The new file is published. The older copy could not be removed; delete it in Drive.'); } }
  }
  async function withdraw(g) {
    if (g.published && g.published.fileId) await call(DRIVE, 'trash_file', { fileId: g.published.fileId });
    g.published = null; await Store.set('groups', g.id, g);
  }
  async function syncGroup(g) {
    const res = await call(DRIVE, 'search_files', { query: `'${g.folderId}' in ancestors and title contains 'Orbit--' and trashed = false`, pageSize: 200, excludeContentSnippets: true });
    const files = fileList(res); const warnings = []; const seen = new Set();
    const mineTitle = E.keystr(E.fileName(g.name, myName()));
    for (const f of files) {
      const t = titleOf(f);
      if (E.keystr(t) === mineTitle) continue;
      const fn = E.parseGroupFileName(t, g.name);
      if (!fn) continue;
      if (fn.duplicate) { warnings.push(`${t}: a duplicate copy, ignored.`); continue; }
      if (seen.has(E.keystr(fn.contributor))) { warnings.push(`${fn.contributor} has more than one file; using the newest.`); continue; }
      try {
        const rows = E.parseGroupCsv(b64text(await call(DRIVE, 'download_file_content', { fileId: f.id })));
        seen.add(E.keystr(fn.contributor));
        await storeMember(g, fn.contributor, rows, f.id);
      } catch (e) { warnings.push(`${t}: ${e.message}`); }
    }
    // contributors who withdrew
    for (const [k, m] of Object.entries(S.members)) if (m.group === g.id && !seen.has(E.keystr(m.contributor))) await dropMember(k);
    g.synced = { at: today(), files: seen.size, warnings }; await Store.set('groups', g.id, g);
    return g.synced;
  }
  async function storeMember(g, contributor, rows, fileId) {
    const key = g.id + '__' + E.hash(E.keystr(contributor));
    await dropMember(key, true);
    const ops = [];
    for (let i = 0; i * MEMBER_PART < Math.max(rows.length, 1); i++) ops.push(['set', 'members', key + '__' + i, { group: g.id, contributor: E.clean(contributor, 80), fileId: fileId || '', synced: today(), rows: rows.slice(i * MEMBER_PART, (i + 1) * MEMBER_PART) }]);
    await Store.many(ops);
    S.members[key] = { group: g.id, contributor: E.clean(contributor, 80), synced: today(), fileId, rows, parts: ops.length };
  }
  async function dropMember(key, keep) {
    const m = S.members[key]; if (!m) return;
    const parts = m.parts || Math.ceil(m.rows.length / MEMBER_PART) || 1;
    await Store.many(Array.from({ length: parts }, (_, i) => ['del', 'members', key + '__' + i]));
    if (!keep) delete S.members[key];
  }
  const groupSettings = (g) => Object.assign({ name: g.name }, g.settings);

  /* ================= backup ================= */
  async function backup() {
    const docs = {};
    for (const col of ['meta', 'obs', 'curated', 'groups', 'members']) docs[col] = Object.fromEntries(await Store.all(col));
    const data = JSON.stringify({ orbitBackup: 1, created: new Date().toISOString(), engine: E.SCORE_VERSION, docs });
    await saveFile(`Orbit backup ${today()}.json`, data, 'application/json');
  }
  async function restore(data) {
    if (!data || !data.orbitBackup || !data.docs) throw Error('This is not an Orbit backup.');
    const ops = [];
    for (const col of ['meta', 'obs', 'curated', 'groups', 'members']) for (const [id, d] of Object.entries(data.docs[col] || {})) if (d && typeof d === 'object') ops.push(['set', col, E.segment(id), d]);
    await Store.many(ops); await loadAll(); rebuild();
  }

  /* ================= UI helpers ================= */
  const monogram = (n, size) => { const ini = String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); return `<span class="monogram" style="width:${size || 34}px;height:${size || 34}px;font-size:${Math.round((size || 34) * 0.38)}px" aria-hidden="true">${esc(ini)}</span>`; };
  const scoreChip = (p) => Number.isInteger(p.s) ? `<span class="score" title="${p.override !== null ? 'Set by you' : p.imported !== null && p.s === p.imported ? 'Imported score' : 'Proximity score'}">${p.s}</span>` : '<span class="score none" title="Not enough evidence for a score">—</span>';
  const tagHtml = (t, cls) => `<span class="tag ${cls || ''}">${esc(t)}</span>`;
  const srcNames = (p) => p.sources.map((s) => (E.SOURCES[s] || { name: 'Imported' }).name).join(', ');
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 4200); }
  async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('Copied.'); } catch { toast('Select the text and copy it.'); } ta.remove(); } }
  function ask(title, body, okLabel, danger) {
    return new Promise((res) => {
      const d = $('#confirmBox');
      d.innerHTML = `<div class="dh"><h3 id="confirmTitle">${esc(title)}</h3></div><div class="db">${body}<div class="flex" style="justify-content:flex-end"><button type="button" class="outline" data-x="no">Cancel</button><button type="button" class="${danger ? 'outline danger' : 'primary'}" data-x="yes">${esc(okLabel || 'Continue')}</button></div></div>`;
      d.onclick = (e) => { const b = e.target.closest('[data-x]'); if (!b) return; d.close(); res(b.dataset.x === 'yes'); };
      d.oncancel = () => res(false); d.showModal();
    });
  }
  function modal(html) { const d = $('#modal'); d.innerHTML = html; if (!d.open) d.showModal(); return d; }
  function closeModal() { const d = $('#modal'); if (d.open) d.close(); }

  /* ================= render ================= */
  const TABS = [['overview', 'Overview'], ['universe', 'My Universe'], ['orbit', 'My Orbit'], ['explore', 'Explore'], ['sources', 'Sources']];
  function render() {
    $('#nav').innerHTML = TABS.map(([k, n]) => `<button type="button" data-tab="${k}" class="${S.tab === k ? 'on' : ''}" aria-current="${S.tab === k ? 'page' : 'false'}">${n}</button>`).join('');
    $('#me').innerHTML = S.state.owner.name ? monogram(S.state.owner.name, 32) : '';
    $('#modepill').textContent = Store.mode === 'live' ? (S.mcp ? 'Private · connectors on' : 'Private workspace') : Store.mode === 'browser' ? 'Offline copy' : 'Not saved';
    $('#storage').textContent = Store.mode === 'live' ? 'Saved privately in this artifact. Only you can read it; Claude reads it when you ask in chat.' : Store.mode === 'browser' ? 'Saved in this browser only. Use Backup to keep a copy or move it.' : 'Storage is unavailable here, so changes last only until you close this page.';
    const app = $('#app');
    if (!ready() && S.tab !== 'sources') { app.innerHTML = welcome(); return; }
    app.innerHTML = ({ overview, universe, orbit, explore, sources })[S.tab]();
    if (S.tab === 'universe') renderList();
    if (S.scan) renderScan();
  }

  function welcome() {
    const st = S.state; const o = st.owner;
    const radios = PERIOD_LIST.map(([k, n]) => `<label class="check"><input type="radio" name="period" value="${k}" ${st.period === k ? 'checked' : ''}> ${n}</label>`).join('');
    return `<div class="heading"><div><h1>Welcome to Orbit</h1><p>Map who you know from your own exports and connectors. Everything stays in your private workspace.</p></div></div>
    <div class="welcome column"><section class="column">
      <div class="flex"><span class="step">1</span><h2>Your details</h2></div>
      <p>Orbit uses these to tell your messages from other people's. They never leave this workspace.</p>
      <div class="info">
        <label>Full name<input id="oName" value="${esc(o.name)}" autocomplete="name"></label>
        <label>Main email<input id="oEmail" type="email" value="${esc(o.email)}" autocomplete="email"></label>
      </div>
      <label>Other addresses and chat display names (comma separated)<input id="oAliases" value="${esc(o.aliases)}" placeholder="work@company.com, Maya R."></label>
      <label class="check"><input id="oUs" type="checkbox" ${o.us ? 'checked' : ''}> My phone shows dates month first (US format)</label>
    </section>
    <section class="column">
      <div class="flex"><span class="step">2</span><h2>Time range</h2></div>
      <p>Choose how far back to look. Nothing is selected until you choose, and there is no limit on how many contacts Orbit keeps.</p>
      <div class="info">${radios}</div>
      <div class="info" id="customRange" ${st.period === 'custom' ? '' : 'hidden'}><label>From<input id="cStart" type="date" value="${esc(st.customStart)}"></label><label>Through<input id="cEnd" type="date" max="${today()}" value="${esc(st.customEnd)}"></label></div>
    </section>
    <section class="column">
      <div class="flex"><span class="step">3</span><h2>Add sources</h2></div>
      <p>Then connect Gmail and Google Calendar, or import exports from LinkedIn, contacts, WhatsApp, Instagram and Facebook.</p>
      <div class="flex"><button type="button" class="primary" data-act="saveSetup">Save and add sources</button>${Store.mode === 'browser' ? '<button type="button" class="outline" data-act="restorePick">Restore a backup</button>' : ''}</div>
    </section></div>`;
  }

  function cards() {
    const P = S.people, scored = P.filter((p) => Number.isInteger(p.s)).length, strong = P.filter((p) => p.s >= 70).length, review = P.filter((p) => p.unresolved).length;
    const srcs = new Set(P.flatMap((p) => p.sources)).size;
    const c = (k, n, label, act) => `<button type="button" class="card" data-act="${act}" data-arg="${k}"><b>${fmt(n)}</b><small>${label}</small></button>`;
    return `<div class="cards">${c('all', P.length, 'People in your universe', 'goUniverse')}${c('scored', scored, 'With a proximity score', 'goUniverse')}${c('strong', strong, 'Strong ties · 70+', 'goUniverse')}${c('review', review, 'Need your review', 'goUniverse')}${c('src', srcs, 'Sources in use', 'goSources')}</div>`;
  }
  function coverageLine() {
    const w = win(); const parts = [`<span>${esc(PERIODS[S.state.period] || '')}: ${esc(E.rangeText(w))}</span>`];
    for (const [k, s] of Object.entries(S.state.scans || {})) {
      const src = E.SOURCES[k] || { name: 'Imported' };
      const iv = (s.cover || []).map(([a, b]) => `${a} → ${b}`).join(', ');
      parts.push(`<span class="${s.partial ? 'warn' : ''}">${esc(src.name)}${iv ? ': ' + esc(iv) : ': listed contacts'}${s.partial ? ' · partial' : ''}</span>`);
    }
    return `<div class="coverage">${parts.join('')}</div>`;
  }

  function overview() {
    const P = S.people;
    if (!P.length) return `<div class="heading"><div><h1>Your universe is empty</h1><p>Add a source to start mapping who you know.</p></div><button type="button" class="primary" data-act="goSources">Add sources</button></div>${coverageLine()}`;
    const sel = S.byId.get(S.sel) || P[0];
    const top = P.slice(0, 60);
    return `<div class="heading"><div><h1>${esc(S.state.owner.name ? S.state.owner.name.split(' ')[0] + '’s universe' : 'Your universe')}</h1><p>Proximity scores come only from evidence you added. Select a person to see why.</p></div>
      <div class="flex"><button type="button" class="outline" data-act="goUniverse" data-arg="review">Review people</button><button type="button" class="primary" data-act="goSources">Add sources</button></div></div>
      ${cards()}${coverageLine()}
      <div class="grid"><section class="workspace">
        <div class="panehead split"><h3>Closest people</h3><div class="tabs" role="tablist"><button type="button" class="${S.view === 'list' ? 'active' : ''}" data-act="view" data-arg="list">List</button><button type="button" class="${S.view === 'map' ? 'active' : ''}" data-act="view" data-arg="map">Map</button></div></div>
        ${S.view === 'map' ? mapSvg(P) : `<div class="record columns"><span>Person</span><span>Company</span><span>Sources</span><span>Proximity</span></div><div id="records">${top.map((p) => recordRow(p, sel)).join('')}</div>`}
      </section><aside class="detail">${detail(sel)}</aside></div>`;
  }
  function recordRow(p, sel) {
    return `<button type="button" class="record ${sel && sel.id === p.id ? 'sel' : ''}" data-act="select" data-id="${esc(p.id)}"><span class="person">${monogram(p.n)}<div><b>${esc(p.n)}</b><small>${esc(p.role || p.quality)}</small></div></span><span>${esc(p.co || '—')}</span><span><small>${esc(srcNames(p))}</small></span><span class="val">${Number.isInteger(p.s) ? `<i><em style="width:${p.s}%"></em></i>${p.s}` : '<small>—</small>'}</span></button>`;
  }
  function mapSvg(P) {
    const pts = P.filter((p) => Number.isInteger(p.s)).slice(0, 160); const W = 600, H = 380, cx = W / 2, cy = H / 2;
    const rings = [[70, 70], [40, 120], [0, 170]];
    const dots = pts.map((p) => {
      const a = (parseInt(E.hash(p.id), 36) % 3600) / 3600 * Math.PI * 2; const r = 30 + (100 - p.s) * 1.45;
      const x = cx + Math.cos(a) * r * 1.5, y = cy + Math.sin(a) * r * 0.95; const pro = p.l1.includes('Professional'), per = p.l1.includes('Personal');
      return `<g class="dot" tabindex="0" role="button" data-act="select" data-id="${esc(p.id)}" aria-label="${esc(p.n)}, ${p.s}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(3 + p.s / 25).toFixed(1)}" fill="${pro ? 'var(--pro)' : per ? 'var(--personal)' : 'var(--muted)'}"></circle><title>${esc(p.n)} · ${p.s}</title></g>`;
    }).join('');
    return `<div class="mapbody"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="People placed by proximity, closest in the centre">${rings.map(([s, r]) => `<ellipse cx="${cx}" cy="${cy}" rx="${r * 1.55}" ry="${r}" fill="none" stroke="var(--map-ring)"></ellipse><text x="${cx + r * 1.55 - 4}" y="${cy - 4}" text-anchor="end" font-size="11" fill="var(--muted)">${s}+</text>`).join('')}${dots}<circle cx="${cx}" cy="${cy}" r="7" fill="var(--map-me)"></circle></svg>
      <small>Showing the ${pts.length} highest scores. Teal: professional · grey-blue: personal · grey: untagged.</small></div>`;
  }
  function components(p) {
    const c = p.sc.components || [];
    if (!Number.isInteger(p.sc.score)) return `<p class="muted">${esc(E.explainText(p.sc))}</p>`;
    return `<div class="tablewrap"><table><thead><tr><th>Component</th><th class="num">Value</th><th class="num">Weight</th><th class="num">Points</th></tr></thead><tbody>${c.map((x) => `<tr><td>${esc(x.name)}${x.missing ? `<br><small>${esc(x.missing)}</small>` : ''}</td><td class="num">${x.missing ? '—' : x.value}</td><td class="num">${x.effective}%</td><td class="num">${x.missing ? '—' : (Math.round(x.points * 10) / 10)}</td></tr>`).join('')}</tbody></table></div>${(p.sc.adjustments || []).length ? `<p class="note">${p.sc.adjustments.map(esc).join(' ')}</p>` : ''}`;
  }
  function detail(p) {
    if (!p) return '<p>Select a person.</p>';
    return `<div class="split"><span class="kicker">Selected</span>${scoreChip(p)}</div>
      <div class="person">${monogram(p.n, 46)}<div class="grow"><h2>${esc(p.n)}</h2><p>${esc([p.role, p.co].filter(Boolean).join(' · ') || 'No company recorded')}</p></div></div>
      ${Number.isInteger(p.s) ? `<div class="meter" aria-hidden="true"><div style="width:${p.s}%"></div></div>` : ''}
      <div>${p.l2.map((t) => tagHtml(t, 'acc')).join('')}${p.tags.map((t) => tagHtml(t)).join('')}${p.unresolved ? tagHtml('Needs review', 'warn') : ''}${!p.ok ? tagHtml('Never shared', 'bad') : ''}</div>
      <p class="evidence">${esc(E.story(p, today()))}</p>
      <div><span class="kicker">Quality</span><p>${esc(p.quality)} · ${esc(srcNames(p))}</p></div>
      <button type="button" class="primary" data-act="profile" data-id="${esc(p.id)}">Open profile</button>`;
  }

  /* ---------- My Universe ---------- */
  function filtered() {
    const f = S.f; const q = E.keystr(f.q);
    let P = S.people.filter((p) => (!q || E.keystr([p.n, p.co, p.role, ...p.tags, ...p.l2, ...p.emails, p.pro ? [p.pro.position, ...(p.pro.roles || []), ...(p.pro.industries || [])].join(' ') : ''].join(' ')).includes(q))
      && (f.kind === 'All' || (f.kind === 'Untagged' ? !p.l1.length : p.l1.includes(f.kind)))
      && (!f.min || (Number.isInteger(p.s) && p.s >= f.min)) && (!f.tag || p.tags.includes(f.tag) || p.l2.includes(f.tag))
      && (f.src === '' || p.sources.includes(+f.src)) && (!f.review || p.unresolved || p.proPending || p.suggest.length));
    if (f.sort === 'name') P = P.slice().sort((a, b) => a.n.localeCompare(b.n));
    if (f.sort === 'recent') P = P.slice().sort((a, b) => (b.last || '').localeCompare(a.last || ''));
    if (f.sort === 'faded') P = P.filter((p) => Number.isInteger(p.s) && p.last).sort((a, b) => (a.last || '').localeCompare(b.last || ''));
    return P;
  }
  function universe() {
    const tags = [...new Set(S.people.flatMap((p) => [...p.l2, ...p.tags]))].sort();
    const srcs = [...new Set(S.people.flatMap((p) => p.sources))].sort((a, b) => a - b);
    const f = S.f; const opt = (v, n, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(n)}</option>`;
    return `<div class="heading"><div><h1>My Universe</h1><p>Everyone Orbit found in your sources. Open a person to correct details, tag them or decide who they are.</p></div></div>
      <div class="filters">
        <input id="fq" type="search" aria-label="Search" placeholder="Search names, companies, roles, tags…" value="${esc(f.q)}">
        <select id="fkind" aria-label="Relationship">${['All', 'Professional', 'Personal', 'Untagged'].map((k) => opt(k, k === 'All' ? 'All relationships' : k, f.kind)).join('')}</select>
        <select id="fmin" aria-label="Minimum score">${[0, 40, 60, 70, 80].map((k) => opt(k, k ? k + '+ score' : 'Any score', f.min)).join('')}</select>
        <select id="ftag" aria-label="Tag">${opt('', 'Any tag', f.tag)}${tags.map((t) => opt(t, t, f.tag)).join('')}</select>
        <select id="fsrc" aria-label="Source">${opt('', 'Any source', f.src)}${srcs.map((s) => opt(s, (E.SOURCES[s] || { name: 'Imported' }).name, f.src)).join('')}</select>
        <select id="fsort" aria-label="Sort">${[['score', 'Closest first'], ['recent', 'Most recent contact'], ['faded', 'Longest since contact'], ['name', 'Name']].map(([k, n]) => opt(k, n, f.sort)).join('')}</select>
        <label class="check" style="align-self:center"><input id="frev" type="checkbox" ${f.review ? 'checked' : ''}> Needs review</label>
      </div>
      <div id="ulist"></div>`;
  }
  function renderList() {
    const P = filtered(); const per = 100; const pages = Math.max(1, Math.ceil(P.length / per)); S.f.page = Math.min(S.f.page, pages - 1);
    const slice = P.slice(S.f.page * per, S.f.page * per + per);
    $('#ulist').innerHTML = `<div class="pager"><small>${fmt(P.length)} of ${fmt(S.people.length)} people</small>${pages > 1 ? `<button type="button" class="outline" data-act="page" data-arg="-1" ${S.f.page ? '' : 'disabled'}>Previous</button><small>Page ${S.f.page + 1} of ${pages}</small><button type="button" class="outline" data-act="page" data-arg="1" ${S.f.page < pages - 1 ? '' : 'disabled'}>Next</button>` : ''}</div>
      <div class="list">${slice.map((p) => `<button type="button" class="item" data-act="profile" data-id="${esc(p.id)}">${monogram(p.n)}<div class="grow"><b>${esc(p.n)}</b><small>${esc([p.role, p.co].filter(Boolean).join(' · ') || srcNames(p))}</small></div><div class="right wide">${p.unresolved ? tagHtml('Review', 'warn') : ''}${p.proPending ? tagHtml('Suggestion', 'acc') : ''}${p.l2.slice(0, 2).map((t) => tagHtml(t, 'acc')).join('')}<small>${esc(p.last ? 'Last ' + p.last : p.quality)}</small></div>${scoreChip(p)}</button>`).join('') || ''}</div>
      ${P.length ? '' : '<p class="muted">No one matches these filters.</p>'}`;
  }

  /* ---------- profile ---------- */
  function openProfile(id) {
    const p = S.byId.get(id); if (!p) return;
    const merged = (S.links.merges || []).some((m) => p.anchors.includes(m[0]) || p.anchors.includes(m[1]));
    const dupes = (p.dupeWith || []).map((i) => S.byId.get(i)).filter(Boolean);
    const l2 = Object.keys(E.L2).map((t) => `<label><input type="checkbox" name="l2" value="${esc(t)}" ${p.l2.includes(t) ? 'checked' : ''}> ${esc(t)} <small>${esc(E.L2[t])}</small></label>`).join('');
    const pro = p.pro, pend = p.proPending;
    const proBlock = (r, pending) => `<div class="muted column"><div><b>${esc([r.position, r.company].filter(Boolean).join(' · ') || 'Professional details')}</b>${r.location ? `<br><small>${esc(r.location)}</small>` : ''}</div>${r.background ? `<p>${esc(r.background)}</p>` : ''}<div>${(r.roles || []).map((t) => tagHtml('Role: ' + t)).join('')}${(r.industries || []).map((t) => tagHtml('Industry: ' + t)).join('')}</div>${(r.sources || []).length ? `<small>Sources: ${(r.sources || []).map((u) => safeUrl(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(new URL(u).hostname)}</a>` : '').join(' · ')} · checked ${esc(r.checked)}</small>` : ''}${pending ? `<div class="flex"><button type="button" class="primary" data-act="proYes" data-id="${esc(p.id)}">Accept</button><button type="button" class="outline" data-act="proNo" data-id="${esc(p.id)}">Reject</button></div>` : ''}</div>`;
    modal(`<div class="dh split"><div class="person">${monogram(p.n, 40)}<div><h2 id="modalTitle">${esc(p.n)}</h2><small>${esc([p.role, p.co].filter(Boolean).join(' · '))}</small></div></div><div class="flex">${scoreChip(p)}<button type="button" class="outline" data-act="close">Close</button></div></div>
    <div class="db">
      ${dupes.length ? `<div class="note column"><b>Is this the same person as…</b>${dupes.map((d) => `<div class="split"><div><b>${esc(d.n)}</b> <small>${esc([d.co, srcNames(d), d.emails[0]].filter(Boolean).join(' · '))}</small>${(p.likely || []).includes(d.id) ? ' ' + tagHtml('Likely the same', 'acc') : ''}</div><div class="links"><button type="button" class="outline" data-act="same" data-id="${esc(p.id)}" data-arg="${esc(d.id)}">Same person</button><button type="button" class="outline" data-act="notsame" data-id="${esc(p.id)}" data-arg="${esc(d.id)}">Different people</button><button type="button" class="text" data-act="later" data-id="${esc(p.id)}" data-arg="${esc(d.id)}">Decide later</button></div></div>`).join('')}<small>Until you decide, this person is left out of anything you share.</small></div>` : ''}
      ${p.suggest.filter((s) => s.tag).map((s) => `<div class="okbox split"><span>Suggested tag <b>${esc(s.tag)}</b>: ${esc(s.why)}</span><button type="button" class="outline" data-act="sugTag" data-id="${esc(p.id)}" data-arg="${esc(s.tag)}">Add tag</button></div>`).join('')}
      ${p.coConflict ? `<div class="note">Sources disagree on company: ${p.coConflict.map((x) => esc(`${x.co} (${x.source}${x.asOf ? ', ' + x.asOf : ''})`)).join(' · ')}. Set the right one below.</div>` : ''}
      <div><span class="kicker">Relationship story</span><p class="evidence">${esc(E.story(p, today()))}</p></div>
      <div><span class="kicker">How the score is calculated</span>${components(p)}<small>${esc(E.SCORE_VERSION)} · ${esc(p.quality)}${p.override !== null ? ' · your score ' + p.override + ' replaces the calculated ' + (p.sc.score ?? '—') : ''}</small></div>
      <div class="info"><div class="muted"><small>First observed</small><b>${esc(p.first || '—')}</b></div><div class="muted"><small>Last direct contact</small><b>${esc(p.last || '—')}</b></div><div class="muted"><small>Sources</small><b style="font-size:14px">${esc(srcNames(p))}</b></div></div>
      ${p.emails.length ? `<small>Addresses: ${p.emails.map(esc).join(', ')}${p.sources.includes(3) ? ' · Gmail search can drop dots in addresses' : ''}</small>` : ''}
      <form id="pform" class="column" data-id="${esc(p.id)}">
        <span class="kicker">Edit</span>
        <div class="info"><label>Name<input name="n" value="${esc(p.n)}"></label><label>Company<input name="co" value="${esc(p.co)}"></label><label>Role<input name="role" value="${esc(p.role)}"></label></div>
        <fieldset class="chips" style="border:0;padding:0;margin:0"><legend class="kicker" style="margin-bottom:6px">Relationship</legend>${l2}</fieldset>
        <label>Private tags (comma separated, never shared)<input name="tags" value="${esc(p.tags.join(', '))}" list="tagIdeas"></label>
        <datalist id="tagIdeas">${E.SUGGESTED_PRIVATE_TAGS.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
        <label>How you know them (shown in the story, never shared)<textarea name="context" rows="2">${esc(p.context)}</textarea></label>
        <label>Private note<textarea name="note" rows="2">${esc(p.note)}</textarea></label>
        <div class="info"><label>Your score (leave blank to use the calculated one)<input name="override" type="number" min="0" max="100" value="${p.override ?? ''}"></label>
        <label class="check" style="align-self:end"><input name="ok" type="checkbox" ${p.ok ? '' : 'checked'}> Never share this person</label></div>
        <div class="flex"><button type="submit" class="primary">Save changes</button>${merged ? `<button type="button" class="outline" data-act="unmerge" data-id="${esc(p.id)}">Undo merge</button>` : ''}</div>
      </form>
      <div class="column"><span class="kicker">Professional details</span>
        ${pro ? proBlock(pro) : ''}${pend ? `<p>Claude suggested these details. Check them before accepting.</p>${proBlock(pend, true)}` : ''}
        ${!pro && !pend ? `<p>None yet. Ask Claude in chat to look this person up on the web; suggestions appear here for you to accept.</p>` : ''}
        <div class="flex"><code class="grow" style="font-size:12.5px;overflow-wrap:anywhere">Look up professional details for ${esc(p.n)}${p.co ? ' at ' + esc(p.co) : ''} in Orbit (id ${esc(p.id)})</code><button type="button" class="outline" data-act="copy" data-arg="${esc(`Look up professional details for ${p.n}${p.co ? ' at ' + p.co : ''} in Orbit (id ${p.id})`)}">Copy request</button></div>
      </div>
    </div>`);
  }
  async function saveProfile(form) {
    const id = form.dataset.id; const fd = new FormData(form); const p = S.byId.get(id); if (!p) return;
    const fields = {};
    for (const k of ['n', 'co', 'role']) { const v = E.clean(fd.get(k)); if (v !== p[k]) fields[k] = v; }
    fields.l2 = fd.getAll('l2'); fields.tags = String(fd.get('tags') || '').split(',').map((t) => t.trim()).filter(Boolean);
    fields.context = String(fd.get('context') || ''); fields.note = String(fd.get('note') || '');
    const ov = String(fd.get('override') || '').trim(); fields.override = ov === '' ? null : +ov;
    fields.ok = !fd.get('ok');
    await edit({ pid: id, op: 'set', fields }, true); render(); openProfile(S.byId.has(id) ? id : (S.people.find((x) => x.anchors.includes(p.anchors[0])) || {}).id); toast('Saved.');
  }

  /* ---------- My Orbit (groups) ---------- */
  function orbit() {
    const groups = Object.values(S.groups);
    const live = !!S.mcp;
    return `<div class="heading"><div><h1>My Orbit</h1><p>Share a list of names, companies and proximity scores with a small group through a private Google Drive folder. Your evidence, notes and private tags never leave this workspace.</p></div>
      <div class="flex">${live ? '<button type="button" class="outline" data-act="joinGroup">Join a group</button><button type="button" class="primary" data-act="newGroup">Create a group</button>' : '<button type="button" class="primary" data-act="newGroupOffline">Prepare a group file</button>'}</div></div>
      ${!live ? '<p class="note">Drive sharing needs the live dashboard with the Google Drive connector. Here you can preview and save your CSV, then put it in the shared folder yourself, and load others’ CSVs for Explore.</p>' : ''}
      <div class="column">${groups.length ? groups.map(groupCard).join('') : '<section><h3>No groups yet</h3><p>Create a group and invite a few people by email, or join one from an invitation.</p></section>'}
      ${!live ? `<section class="column"><h3>Load group files</h3><p>Choose CSV files named Orbit--Group--Person.csv that friends shared with you.</p><div><button type="button" class="outline" data-act="loadCsvs">Choose CSV files</button></div></section>` : ''}</div>`;
  }
  function groupCard(g) {
    const s = g.settings; const members = Object.values(S.members).filter((m) => m.group === g.id);
    const rows = E.exportRows(S.people, groupSettings(g));
    return `<section class="column">
      <div class="split"><div><h2>${esc(g.name)}</h2><small>${g.role === 'owner' ? 'You created this group' : 'You are a member'}${g.folderId ? ` · <a href="${esc(folderUrl(g.folderId))}" target="_blank" rel="noopener noreferrer">Open folder</a>` : ''}</small></div>
        <div class="links">${g.folderId ? `<button type="button" class="outline" data-act="sync" data-id="${esc(g.id)}">Refresh</button>` : ''}<button type="button" class="primary" data-act="preview" data-id="${esc(g.id)}">Preview and publish</button></div></div>
      <div class="info">
        <div class="muted"><small>Your file</small><b>${g.published ? fmt(g.published.count) + ' people' : 'Not shared'}</b><small>${g.published ? 'Published ' + esc(g.published.at) : ''}</small></div>
        <div class="muted"><small>Would share now</small><b>${fmt(rows.length)} people</b><small>${esc(settingsText(s))}</small></div>
        <div class="muted"><small>Contributors loaded</small><b>${members.length}</b><small>${g.synced ? 'Refreshed ' + esc(g.synced.at) : 'Not refreshed yet'}</small></div>
      </div>
      ${g.role === 'member' && !g.myFolderId ? `<div class="note">Choose your folder in this group: <select id="pick-${esc(g.id)}">${(g.subs || []).map((f) => `<option value="${esc(f.id)}">${esc(f.title)}</option>`).join('')}</select> <button type="button" class="outline" data-act="pickFolder" data-id="${esc(g.id)}">Use this folder</button></div>` : ''}
      ${g.role === 'owner' ? `<div><span class="kicker">Members</span><div>${g.members.map((m) => tagHtml(m.email + (m.shared ? '' : ' · not shared'), m.shared ? '' : 'warn')).join('') || '<small>Only you</small>'}</div></div>` : ''}
      ${g.checked ? `<div class="${g.checked.odd.length ? 'badbox' : 'okbox'}">${g.checked.odd.length ? 'Unexpected access: ' + g.checked.odd.map(esc).join(', ') + '. Remove it in Drive.' : 'Access checked ' + esc(g.checked.at) + ': only you and the members you invited.'}</div>` : ''}
      ${g.synced && g.synced.warnings.length ? `<div class="note">${g.synced.warnings.map(esc).join('<br>')}</div>` : ''}
      <details><summary>Group settings and actions</summary><div class="column section">
        <div class="info"><label>Minimum score<input type="number" min="0" max="100" data-gset="min" data-id="${esc(g.id)}" value="${s.min}"></label>
          <label>Share<select data-gset="kind" data-id="${esc(g.id)}">${['All', 'Professional', 'Personal'].map((k) => `<option ${s.kind === k ? 'selected' : ''} value="${k}">${k === 'All' ? 'All relationships' : k + ' only'}</option>`).join('')}</select></label>
          <label>Tags in the file<select data-gset="level" data-id="${esc(g.id)}">${[[0, 'No tags'], [1, 'Professional / Personal'], [2, 'Detailed (Colleagues, Friends…)']].map(([k, n]) => `<option ${s.level === k ? 'selected' : ''} value="${k}">${n}</option>`).join('')}</select></label></div>
        <label class="check"><input type="checkbox" data-gset="pro" data-id="${esc(g.id)}" ${s.pro ? 'checked' : ''}> Include confirmed professional details (position, role, industry, location)</label>
        <label>Never share people with these private tags (comma separated)<input data-gset="excludeTags" data-id="${esc(g.id)}" value="${esc((s.excludeTags || []).join(', '))}"></label>
        <div class="links">${g.role === 'owner' && S.mcp ? `<button type="button" class="outline" data-act="addMember" data-id="${esc(g.id)}">Invite someone</button><button type="button" class="outline" data-act="check" data-id="${esc(g.id)}">Check who has access</button>` : ''}${g.published && S.mcp ? `<button type="button" class="outline danger" data-act="withdraw" data-id="${esc(g.id)}">Withdraw my file</button>` : ''}<button type="button" class="text danger" data-act="forget" data-id="${esc(g.id)}">Remove from Orbit</button></div>
      </div></details></section>`;
  }
  const settingsText = (s) => [s.min ? s.min + '+ score' : 'any score', s.kind === 'All' ? 'all relationships' : s.kind.toLowerCase() + ' only', ['no tags', 'L1 tags', 'L2 tags'][s.level], s.pro ? 'professional details' : '', (s.excludeTags || []).length ? 'excluding ' + s.excludeTags.join(', ') : ''].filter(Boolean).join(' · ');
  function openPreview(g) {
    const rows = E.exportRows(S.people, groupSettings(g)); const d = E.diffRows(g.published && g.published.rows, rows);
    const fileName = E.fileName(g.name, myName());
    modal(`<div class="dh split"><h2 id="modalTitle">Preview · ${esc(g.name)}</h2><button type="button" class="outline" data-act="close">Close</button></div><div class="db">
      <p>This is exactly what the file will contain: <b>${fmt(rows.length)}</b> people, ${esc(settingsText(g.settings))}. People who need review, who are marked never share, or who have no score are left out.</p>
      ${g.published ? `<p class="muted">Changes since ${esc(g.published.at)}: ${d.added.length} added · ${d.removed.length} removed · ${d.changed.length} changed</p>` : ''}
      <div class="tablewrap scroll"><table><thead><tr><th>Person</th><th>Company</th><th class="num">Proximity</th><th>Tags</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td class="num">${r[2]}</td><td><small>${esc(r[3])}</small></td><td><button type="button" class="text" data-act="blockRow" data-id="${esc(g.id)}" data-arg="${esc(r[0] + '|' + r[1])}">Leave out</button></td></tr>`).join('')}</tbody></table></div>
      <small>File name: ${esc(fileName)}</small>
      <div class="flex" style="justify-content:flex-end"><button type="button" class="outline" data-act="saveCsv" data-id="${esc(g.id)}">Save CSV</button>${S.mcp && g.folderId ? `<button type="button" class="primary" data-act="publish" data-id="${esc(g.id)}" ${rows.length ? '' : 'disabled'}>Publish to the group folder</button>` : ''}</div>
    </div>`);
  }

  /* ---------- Explore ---------- */
  function explore() {
    const groups = Object.values(S.groups); const members = Object.values(S.members);
    const X = S.explore;
    return `<div class="heading"><div><h1>Explore</h1><p>Search the lists your groups shared to find who can introduce you. Only names, companies, scores and shared tags are searched.</p></div></div>
      <section class="column"><form id="xform" class="filters" style="margin:0"><input id="xq" type="search" aria-label="Who are you looking for" placeholder="Who can introduce me to a cybersecurity CEO?" value="${esc(X.q)}">
        <select id="xg" aria-label="Group"><option value="">All groups</option>${groups.map((g) => `<option value="${esc(g.id)}" ${X.group === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>
        <button type="submit" class="primary" ${X.busy ? 'disabled' : ''}>${X.busy ? 'Searching…' : 'Search'}</button></form>
        <small>${members.length ? `${members.length} contributor list${members.length === 1 ? '' : 's'} loaded · ${fmt(members.reduce((s, m) => s + m.rows.length, 0))} people` : 'No group lists loaded yet. Refresh a group in My Orbit first.'}${S.sample ? ' · Claude turns your question into search terms; only the question is sent.' : ''}</small></section>
      <div class="column section">${X.results ? exploreResults(X.results) : ''}</div>`;
  }
  function exploreResults(R) {
    if (!R.items.length) return `<p class="muted">No matches${R.criteria ? ' for ' + esc(critText(R.criteria)) : ''}. Try broader words, or ask contributors to include professional details.</p>`;
    return `<small>${fmt(R.items.length)} ${R.items.length === 1 ? 'match' : 'matches'}${R.criteria ? ' · searched for ' + esc(critText(R.criteria)) : ''}</small><div class="list">${R.items.slice(0, 80).map((e, i) => `<div class="item"><div class="grow"><b>${esc(e.n)}</b>${e.co ? ` <small style="display:inline">· ${esc(e.co)}</small>` : ''}
      <div>${e.met.map((t) => tagHtml('✓ ' + t, 'good')).join('')}${e.missing.map((t) => tagHtml('Not confirmed: ' + t, 'warn')).join('')}${e.uncertain ? tagHtml('Same name at another company', 'warn') : ''}${e.direct ? tagHtml(e.direct.sure ? 'You already know them' + (Number.isInteger(e.direct.s) ? ' · ' + e.direct.s : '') : 'Someone with this name is in your universe', 'acc') : ''}</div>
      <div class="paths">${e.paths.slice(0, 4).map((pt, j) => `<div class="split"><small>Through <b>${esc(pt.via)}</b> · ${pt.s} · ${esc((S.groups[pt.group] || {}).name || '')}</small><button type="button" class="text" data-act="intro" data-arg="${i}:${j}">Copy intro request</button></div>`).join('')}</div></div></div>`).join('')}</div>`;
  }
  const critText = (c) => [...(c.titles || []), ...(c.roles || []), ...(c.industries || []), ...(c.companies || []), ...(c.locations || [])].join(', ') || c.text || '';
  async function runExplore(q, groupId) {
    const X = S.explore; X.q = q; X.group = groupId; X.busy = true; render();
    const members = Object.values(S.members).filter((m) => !groupId || m.group === groupId).map((m) => ({ name: m.contributor, group: m.group, rows: m.rows }));
    let criteria = { text: q };
    if (S.sample && q.trim().split(/\s+/).length > 2) {
      try {
        const c = await S.sample.json(`Turn this request to find people into search criteria for a contact list whose rows have a name, company and tags like "Position: CEO", "Role: Engineering", "Industry: Cybersecurity", "Location: Tel Aviv". Reply with JSON only: {"titles":[],"roles":[],"industries":[],"companies":[],"locations":[]}. Use short words likely to appear in such tags, include common synonyms as separate entries only when they mean the same thing, and leave a list empty when the request does not say. Request: ${JSON.stringify(q.slice(0, 300))}`, { modelTier: 'quick' });
        if (c && typeof c === 'object') criteria = { text: q, titles: arr(c.titles), roles: arr(c.roles), industries: arr(c.industries), companies: arr(c.companies), locations: arr(c.locations) };
      } catch (e) { if (e && e.code === 'not_granted') S.sample = null; }
    }
    // synonyms produce several labels for one need; any one is enough
    const items = mergeSynonyms(E.explore(members, criteria, S.people));
    X.results = { items, criteria: critText(criteria) !== q ? criteria : null }; X.busy = false; render();
  }
  const arr = (a) => (Array.isArray(a) ? a.map((x) => E.clean(x, 40)).filter(Boolean).slice(0, 6) : []);
  function mergeSynonyms(items) { return items; }

  /* ---------- Sources ---------- */
  function sources() {
    const st = S.state; const w = win();
    const scanCard = (src) => {
      const S0 = E.SOURCES[src]; const sc = st.scans[src] || {}; const status = serverStatus(S0.connector);
      const running = S.scan && S.scan.src === src;
      const iv = (sc.cover || []).map(([a, b]) => `${a} → ${b}`).join(', ');
      return `<section><div class="split"><h3>${esc(S0.name)}</h3>${tagHtml(status.label, status.cls)}</div>
        <p>${src === 3 ? 'Reads sender, recipients and dates of direct mail. Subjects and message text are never read.' : 'Reads dates, attendees and responses. Titles and descriptions are never stored.'}</p>
        <small>${iv ? 'Covered: ' + esc(iv) : 'Not scanned yet'}${sc.partial && !running ? ' · partial' : ''}${sc.last ? ' · last ' + esc(sc.last) : ''}</small>
        ${running ? '<div id="scanProgress"></div>' : ''}
        ${S.notes[src] ? `<p class="note">${esc(S.notes[src])}</p>` : ''}
        <div class="links">${S.mcp ? (running ? '<button type="button" class="outline" data-act="stopScan">Pause</button>' : `<button type="button" class="primary" data-act="scan" data-arg="${src}" ${w && !S.scan ? '' : 'disabled'}>${sc.partial ? 'Resume scan' : iv ? 'Scan again' : 'Scan'}</button>`) : ''}<button type="button" class="outline" data-act="import" data-arg="${src}" ${w ? '' : 'disabled'}>Import ${src === 3 ? 'MBOX' : 'ICS'} file</button></div>
        <details><summary>Export instead</summary><p>${esc(S0.how)}</p>${safeUrl(S0.url) ? `<a href="${esc(S0.url)}" target="_blank" rel="noopener noreferrer">Open the export page</a>` : ''}</details></section>`;
    };
    const fileCard = (S0) => {
      const sc = st.scans[S0.id] || {};
      const n = S.people.filter((p) => p.sources.includes(S0.id)).length;
      return `<section><div class="split"><h3>${esc(S0.name)}</h3>${sc.last ? tagHtml('Imported', 'good') : tagHtml(S0.format)}</div><p>${esc(S0.how)}</p>
        <small>${sc.last ? `${fmt(n)} people · last import ${esc(sc.last)}` : 'Not imported yet'}</small>
        ${S.notes[S0.id] ? `<p class="${/error|could not|not /i.test(S.notes[S0.id]) ? 'note' : 'okbox'}">${esc(S.notes[S0.id])}</p>` : ''}
        ${[0, 1, 5].includes(S0.id) ? `<label class="check"><input type="checkbox" id="undated-${S0.id}"> ${S0.id === 0 ? 'Include connections made before the time range' : 'Include contacts (exports have no dates)'}</label>` : ''}
        <div class="links"><button type="button" class="primary" data-act="import" data-arg="${S0.id}" ${w ? '' : 'disabled'}>Choose files</button>${[6, 7].includes(S0.id) ? `<button type="button" class="outline" data-act="importFolder" data-arg="${S0.id}" ${w ? '' : 'disabled'}>Choose folder</button>` : ''}${safeUrl(S0.url) ? `<a href="${esc(S0.url)}" target="_blank" rel="noopener noreferrer">Export page</a>` : ''}</div></section>`;
    };
    const radios = PERIOD_LIST.map(([k, n]) => `<label class="check"><input type="radio" name="period" value="${k}" ${st.period === k ? 'checked' : ''}> ${n}</label>`).join('');
    return `<div class="heading"><div><h1>Sources</h1><p>Connect or import what you want Orbit to read. Importing the same export again replaces it, so nothing is counted twice.</p></div></div>
      <section class="column"><div class="split"><h3>Time range</h3><small>${esc(E.rangeText(w))}</small></div><div class="info">${radios}</div>
        <div class="info" id="customRange" ${st.period === 'custom' ? '' : 'hidden'}><label>From<input id="cStart" type="date" value="${esc(st.customStart)}"></label><label>Through<input id="cEnd" type="date" max="${today()}" value="${esc(st.customEnd)}"></label></div>
        <div class="info"><label>Full name<input id="oName" value="${esc(st.owner.name)}"></label><label>Main email<input id="oEmail" type="email" value="${esc(st.owner.email)}"></label><label>Other addresses and chat names<input id="oAliases" value="${esc(st.owner.aliases)}"></label></div>
        <label class="check"><input id="oUs" type="checkbox" ${st.owner.us ? 'checked' : ''}> Dates in my chat exports are month first</label>
        <div><button type="button" class="outline" data-act="saveSetup">Save details</button></div></section>
      <h2 class="section">Connectors</h2><div class="sources">${scanCard(3)}${scanCard(2)}</div>
      <h2 class="section">Files</h2><div class="sources">${E.SOURCES.filter((s) => s.route === 'file').map(fileCard).join('')}
        <section><div class="split"><h3>Earlier Orbit or Network Builder file</h3>${tagHtml('JSON')}</div><p>Imports saved scores, tags and notes from an earlier version, or an update file Claude prepared for you.</p>${S.notes[8] ? `<p class="okbox">${esc(S.notes[8])}</p>` : ''}<div class="links"><button type="button" class="outline" data-act="import" data-arg="8">Choose file</button></div></section></div>
      ${(st.inbox || []).length ? `<h2 class="section">Changes from Claude</h2><div class="list">${st.inbox.slice(0, 8).map((x) => `<div class="item"><div class="grow"><b>${esc(x.note || 'Update')}</b><small>${esc(x.at)} · ${x.ok} applied${x.failed.length ? ' · skipped: ' + esc(x.failed.join('; ')) : ''}</small></div></div>`).join('')}</div>` : ''}
      <h2 class="section">Backup and privacy</h2>${privacy()}`;
  }
  function privacy() {
    return `<section class="column"><p>${Store.mode === 'live' ? 'Your workspace is stored in this artifact’s private database. Only you can read it, even if you share the artifact link. Claude reads it only when you ask in chat.' : 'Your workspace is stored in this browser. Clearing site data removes it, so keep a backup.'}</p>
      <p>Message text, subjects and event titles are never stored. Group files contain only names, companies, scores and the tags you choose.</p>
      <div class="links"><button type="button" class="outline" data-act="backup">Save a backup</button><button type="button" class="outline" data-act="restorePick">Restore a backup</button><button type="button" class="text danger" data-act="wipe">Delete my Orbit data</button></div></section>`;
  }

  /* ================= events ================= */
  function readSetup() {
    const st = S.state; const v = (id) => ($('#' + id) ? $('#' + id).value : '');
    st.owner = { name: E.clean(v('oName'), 80), email: E.clean(v('oEmail'), 120), aliases: E.clean(v('oAliases'), 400), us: !!($('#oUs') && $('#oUs').checked) };
    const p = ($('input[name=period]:checked') || {}).value || st.period;
    st.period = p || ''; st.customStart = v('cStart') || st.customStart; st.customEnd = v('cEnd') || st.customEnd;
  }
  const pendingFile = { src: null };
  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-tab],[data-act]'); if (!t) return;
    if (t.dataset.tab) { S.tab = t.dataset.tab; render(); window.scrollTo(0, 0); return; }
    const act = t.dataset.act, id = t.dataset.id, arg = t.dataset.arg;
    try {
      if (act === 'saveSetup') {
        readSetup();
        if (!S.state.owner.email || !E.normEmail(S.state.owner.email)) return toast('Add your main email address.');
        if (!S.state.period) return toast('Choose a time range.');
        if (!win()) return toast(S.state.period === 'custom' ? 'Choose a start date on or before the end date, ending today or earlier.' : 'Choose a time range.');
        await saveState(); rebuild(); if (S.tab !== 'sources') S.tab = 'sources'; render(); toast('Saved.');
      }
      else if (act === 'goSources') { S.tab = 'sources'; render(); }
      else if (act === 'goUniverse') { S.tab = 'universe'; Object.assign(S.f, { review: arg === 'review', min: arg === 'strong' ? 70 : 0, kind: 'All', page: 0, q: '' }); if (arg === 'scored') S.f.min = 1; render(); }
      else if (act === 'view') { S.view = arg; render(); }
      else if (act === 'select') { S.sel = id; if (window.matchMedia('(max-width:640px)').matches) openProfile(id); else render(); }
      else if (act === 'profile') openProfile(id);
      else if (act === 'close') closeModal();
      else if (act === 'page') { S.f.page += +arg; renderList(); window.scrollTo(0, 0); }
      else if (act === 'same') { const p = S.byId.get(id), q = S.byId.get(arg); if (await ask('Combine these records?', `<p>${esc(p.n)} and ${esc(q.n)} will become one person with both sources. You can undo this from the profile.</p>`, 'Combine')) { await edit({ pid: id, op: 'merge', others: [arg] }); const np = S.people.find((x) => x.anchors.includes(p.anchors[0])); if (np) openProfile(np.id); else closeModal(); toast('Combined.'); } }
      else if (act === 'notsame') { await edit({ pid: id, op: 'notSame', others: [arg] }); openProfile(id); toast('Kept apart.'); }
      else if (act === 'later') { await edit({ pid: id, op: 'later', others: [arg] }); openProfile(id); }
      else if (act === 'unmerge') { if (await ask('Undo the merge?', '<p>The records go back to being separate people.</p>', 'Undo merge')) { await edit({ pid: id, op: 'unmerge' }); closeModal(); } }
      else if (act === 'sugTag') { const p = S.byId.get(id); await edit({ pid: id, op: 'set', fields: { l2: [...p.l2, arg] } }); openProfile(id); }
      else if (act === 'proYes' || act === 'proNo') { await edit({ pid: id, op: 'proDecision', fields: { accept: act === 'proYes' } }); openProfile(id); }
      else if (act === 'copy') copy(arg);
      else if (act === 'import' || act === 'importFolder') {
        pendingFile.src = +arg; pendingFile.undated = !!($('#undated-' + arg) && $('#undated-' + arg).checked);
        const inp = act === 'importFolder' ? $('#folderPick') : $('#sourceFile');
        inp.accept = ({ 0: '.csv,.zip', 1: '.csv,.vcf', 2: '.ics,.zip', 3: '.mbox,.zip', 4: '.txt,.zip', 5: '.vcf', 6: '.json,.zip', 7: '.json,.zip', 8: '.json' })[arg] || '';
        inp.value = ''; inp.click();
      }
      else if (act === 'restorePick') { pendingFile.src = 'restore'; const inp = $('#sourceFile'); inp.accept = '.json'; inp.value = ''; inp.click(); }
      else if (act === 'loadCsvs') { pendingFile.src = 'csv'; const inp = $('#sourceFile'); inp.accept = '.csv'; inp.value = ''; inp.click(); }
      else if (act === 'scan') scan(+arg);
      else if (act === 'stopScan') { if (S.scan) S.scan.stop = true; toast('Pausing after this month…'); }
      else if (act === 'backup') await backup();
      else if (act === 'wipe') {
        if (await ask('Delete all Orbit data?', '<p>This permanently deletes your people, scores, tags, notes and group settings from this workspace. Files you already shared in Drive stay there until you remove them. This cannot be undone. Save a backup first if you may want it back.</p>', 'Delete everything', true)) {
          for (const col of ['meta', 'obs', 'curated', 'index', 'groups', 'members', 'edits']) await Store.many((await Store.all(col)).map(([i]) => ['del', col, i]));
          await loadAll(); rebuild(); S.tab = 'overview'; render(); toast('Deleted.');
        }
      }
      else if (act === 'newGroup' || act === 'newGroupOffline') groupDialog(act === 'newGroupOffline');
      else if (act === 'createGroup') {
        const name = E.clean($('#gName').value, 60); const emails = $('#gEmails') ? $('#gEmails').value.split(/[,\s]+/).map((x) => x.trim()).filter((x) => E.normEmail(x)) : [];
        if (!name) return toast('Name the group.');
        if (!S.mcp || t.dataset.offline) { const g = { id: gid(name), name, role: 'owner', created: today(), members: [], settings: { min: 0, kind: 'All', level: 0, pro: false, excludeTags: ['Current customer'], block: [] }, published: null }; S.groups[g.id] = g; await Store.set('groups', g.id, g); closeModal(); render(); return; }
        if (!(await ask('Create the folder and share it?', `<p>Orbit will create “Orbit – ${esc(name)}” in your Google Drive${emails.length ? ` and share it with ${emails.map(esc).join(', ')}. Each person gets read access to the group and write access to their own subfolder. Google emails them an invitation.` : '.'}</p><p>You will be asked to approve each Drive action.</p>`, 'Create and share'))) return;
        t.disabled = true; t.textContent = 'Working…';
        const g = await createGroup(name, emails); await checkAccess(g).catch(() => {}); closeModal(); render(); toast('Group created.');
      }
      else if (act === 'joinGroup') modal(`<div class="dh split"><h2 id="modalTitle">Join a group</h2><button type="button" class="outline" data-act="close">Close</button></div><div class="db"><p>Open the invitation email from Google Drive and copy the folder link.</p><label>Folder link<input id="jLink" placeholder="https://drive.google.com/drive/folders/…"></label><label>Group name<input id="jName" placeholder="Friends"></label><div class="flex" style="justify-content:flex-end"><button type="button" class="primary" data-act="doJoin">Join</button></div></div>`);
      else if (act === 'doJoin') { t.disabled = true; await joinGroup($('#jLink').value, $('#jName').value); closeModal(); render(); toast('Joined. Choose your folder, then preview your file.'); }
      else if (act === 'pickFolder') { const g = S.groups[id]; g.myFolderId = $('#pick-' + id).value; await Store.set('groups', g.id, g); render(); }
      else if (act === 'addMember') { modal(`<div class="dh split"><h2 id="modalTitle">Invite someone</h2><button type="button" class="outline" data-act="close">Close</button></div><div class="db"><label>Email address<input id="mEmail" type="email"></label><div class="flex" style="justify-content:flex-end"><button type="button" class="primary" data-act="doAdd" data-id="${esc(id)}">Share folder</button></div></div>`); }
      else if (act === 'doAdd') { const e = $('#mEmail').value.trim(); if (!E.normEmail(e)) return toast('Enter an email address.'); if (!(await ask('Share with ' + e + '?', '<p>They get read access to the group folder and write access to their own subfolder. Google emails them an invitation.</p>', 'Share'))) return; await addMember(S.groups[id], e); await checkAccess(S.groups[id]).catch(() => {}); closeModal(); render(); }
      else if (act === 'check') { const c = await checkAccess(S.groups[id]); render(); toast(c.odd.length ? 'Unexpected access found.' : 'Access looks right.'); }
      else if (act === 'sync') { t.disabled = true; t.textContent = 'Refreshing…'; const r = await syncGroup(S.groups[id]); render(); toast(`Loaded ${r.files} contributor file${r.files === 1 ? '' : 's'}.`); }
      else if (act === 'preview') openPreview(S.groups[id]);
      else if (act === 'blockRow') { const g = S.groups[id]; const [n, co] = arg.split('|'); const p = S.people.find((x) => x.n === n && (x.co === co || (x.pro && x.pro.company === co))); if (p) { g.settings.block = [...new Set([...(g.settings.block || []), p.id])]; await Store.set('groups', g.id, g); } openPreview(g); }
      else if (act === 'saveCsv') { const g = S.groups[id]; await saveFile(E.fileName(g.name, myName()), E.csvText(E.exportRows(S.people, groupSettings(g))), 'text/csv'); }
      else if (act === 'publish') {
        const g = S.groups[id]; const rows = E.exportRows(S.people, groupSettings(g));
        if (!(await ask('Publish to ' + g.name + '?', `<p>${fmt(rows.length)} rows go to your folder in the group’s Drive folder, where every member can read them.${g.published ? ' Your previous file is moved to the trash.' : ''}</p>`, 'Publish'))) return;
        t.disabled = true; t.textContent = 'Publishing…'; await publish(g, rows); closeModal(); render(); toast('Published.');
      }
      else if (act === 'withdraw') { const g = S.groups[id]; if (await ask('Withdraw your file?', '<p>Your file is moved to the trash in Drive, so members stop seeing it at their next refresh. Anyone who already downloaded it keeps their copy.</p>', 'Withdraw', true)) { await withdraw(g); render(); toast('Withdrawn.'); } }
      else if (act === 'forget') { const g = S.groups[id]; if (await ask('Remove ' + g.name + ' from Orbit?', '<p>Orbit forgets this group and the lists it loaded. Nothing in Drive changes.</p>', 'Remove', true)) { for (const k of Object.keys(S.members)) if (S.members[k].group === id) await dropMember(k); await Store.del('groups', id); delete S.groups[id]; render(); } }
      else if (act === 'intro') { const [i, j] = arg.split(':').map(Number); const e = S.explore.results.items[i]; copy(E.introDraft(e, e.paths[j], S.state.owner.name)); }
    } catch (e) {
      console.warn(e);
      const server = /scan|Group|Member|join|sync|publish|withdraw|check|Add/i.test(act) ? DRIVE : '';
      toast(e && e.code ? mcpMessage(e, server || 'The connector') : (e && e.message) || 'Something went wrong.');
      if (t.disabled) { t.disabled = false; }
      render();
    }
  });
  function groupDialog(offline) {
    modal(`<div class="dh split"><h2 id="modalTitle">${offline ? 'Prepare a group file' : 'Create a group'}</h2><button type="button" class="outline" data-act="close">Close</button></div><div class="db">
      <label>Group name<input id="gName" placeholder="Friends"></label>
      ${offline ? '<p>You can preview and save your CSV for this group, then add it to the shared folder yourself.</p>' : '<label>Invite by email (comma separated)<input id="gEmails" placeholder="dana@example.com, sam@example.com"></label><p>Keep groups small and personal. Everyone in the group can read every member’s file.</p>'}
      <div class="flex" style="justify-content:flex-end"><button type="button" class="primary" data-act="createGroup" ${offline ? 'data-offline="1"' : ''}>${offline ? 'Create' : 'Continue'}</button></div></div>`);
  }
  document.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (t.name === 'period') { const cr = $('#customRange'); if (cr) cr.hidden = t.value !== 'custom'; }
    if (t.id === 'sourceFile' || t.id === 'folderPick') {
      const files = [...t.files]; if (!files.length) return; const src = pendingFile.src;
      try {
        if (src === 'restore') { const data = JSON.parse(await files[0].text()); if (!(await ask('Restore this backup?', '<p>Documents in the backup replace the matching ones in this workspace.</p>', 'Restore'))) return; await restore(data); render(); toast('Restored.'); return; }
        if (src === 'csv') { let n = 0; const errs = []; for (const f of files) { const fn = E.parseGroupFileName(f.name); if (!fn || fn.duplicate) { errs.push(f.name + ': name must be Orbit--Group--Person.csv'); continue; } try { let g = Object.values(S.groups).find((x) => E.keystr(x.name) === E.keystr(fn.group)); if (!g) { g = { id: gid(fn.group), name: E.clean(fn.group, 60), role: 'member', created: today(), members: [], settings: { min: 0, kind: 'All', level: 0, pro: false, excludeTags: ['Current customer'], block: [] }, published: null }; S.groups[g.id] = g; await Store.set('groups', g.id, g); } await storeMember(g, fn.contributor, E.parseGroupCsv(await f.text()), ''); n++; } catch (e) { errs.push(f.name + ': ' + e.message); } } render(); toast(`Loaded ${n} file${n === 1 ? '' : 's'}${errs.length ? ' · ' + errs.join(' · ') : ''}`); return; }
        S.notes[src] = 'Reading files…'; render();
        const r = await importFiles(src, files, pendingFile.undated);
        S.notes[src] = [...r.notes, ...r.errors].join(' · ').slice(0, 600) || 'Done.';
        render(); toast(r.errors.length ? 'Some files could not be read.' : 'Imported.');
      } catch (e) { S.notes[src] = e.message; render(); }
    }
    if (t.dataset && t.dataset.gset) {
      const g = S.groups[t.dataset.id]; const k = t.dataset.gset;
      g.settings[k] = k === 'pro' ? t.checked : k === 'min' ? Math.max(0, Math.min(100, +t.value || 0)) : k === 'level' ? +t.value : k === 'excludeTags' ? t.value.split(',').map((x) => x.trim()).filter(Boolean) : t.value;
      await Store.set('groups', g.id, g); render();
    }
    const map = { fkind: 'kind', fmin: 'min', ftag: 'tag', fsrc: 'src', fsort: 'sort', frev: 'review' };
    if (map[t.id]) { S.f[map[t.id]] = t.type === 'checkbox' ? t.checked : t.id === 'fmin' ? +t.value : t.value; S.f.page = 0; renderList(); }
  });
  let qTimer = null;
  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'fq') { clearTimeout(qTimer); qTimer = setTimeout(() => { S.f.q = t.value; S.f.page = 0; renderList(); }, 150); }
    if (t.id === 'global') { clearTimeout(qTimer); qTimer = setTimeout(() => { S.f.q = t.value; S.f.page = 0; if (S.tab !== 'universe') { S.tab = 'universe'; render(); const fq = $('#fq'); if (fq) { fq.value = t.value; } } else { const fq = $('#fq'); if (fq) fq.value = t.value; renderList(); } }, 200); }
  });
  document.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = ev.target;
    if (f.id === 'pform') await saveProfile(f).catch((e) => toast(e.message));
    if (f.id === 'xform') await runExplore($('#xq').value, $('#xg').value).catch((e) => { S.explore.busy = false; toast(e.message); render(); });
  });
  $('#brand').addEventListener('click', () => { S.tab = 'overview'; render(); });
  $('#aboutBtn').addEventListener('click', () => { modal(`<div class="dh split"><h2 id="modalTitle">Backup and privacy</h2><button type="button" class="outline" data-act="close">Close</button></div><div class="db">${privacy()}</div>`); });
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

  /* ================= start ================= */
  async function start() {
    await Store.open();
    try { await loadAll(); } catch (e) { console.warn(e); S.state = blankState(); S.links = { merges: [], splits: [] }; toast('Your saved data could not be read yet. Reload the page in a moment.'); }
    if (Store.mode === 'live') { try { const inbox = await Store.all('edits'); if (inbox.length) { rebuild(); await processInbox(inbox); } } catch (e) { console.warn(e); } }
    rebuild(); render(); watchInbox(); lightUp();
  }
  window.OrbitApp = { S, Store, rebuild, render, importFiles, storeMember }; // used by the tests and for debugging // for debugging in the browser console
  start();
})();
