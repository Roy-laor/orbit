# Orbit data model

The dashboard is one Artifact with a private database (`db`). Its rules let only the owner read or write, so a shared link never exposes the data. Claude reads and writes it with the **ArtifactData** tool (`action`: get, list, query, set, update, delete, batch).

Every document the page writes carries `_id` equal to its document id (used for paging). Add `"_id": "<doc id>"` to anything Claude writes into `obs/`, `curated/` or `members/`.

| Collection | Documents | What is inside | Who writes |
|---|---|---|---|
| `meta` | `state` | owner `{name, email, aliases, us}`, `period` (`90`, `1`, `3`, `5`, `all`, `custom`), `customStart`, `customEnd`, `scans` per source id `{cover:[[start,end]], partial, last, route}`, `inbox` (last 20 applied edit batches) | page; Claude only for the time range or details the user stated |
| `meta` | `links` | `merges: [[idA, idB, date, pidA, pidB]]`, `splits: [recordId]` | page, or Claude through `edits` |
| `obs` | `<stream>__<YYYYQn>-<shard>` and `<stream>__static-<k>` | raw evidence per stream: `recs: {key: {n, ids, co, role, connected, d: {day: [out, in, meet, invite, group]}}}`, `cover` | page or the CLI |
| `curated` | `c00` … `c31` | `{people: {pid: {anchors, n, co, role, l2, tags, note, context, ok, override, notSame, decided, employment, pro}}}` | page only (Claude goes through `edits`) |
| `index` | `i00` … | compact rows for chat: `{id, n, co, role, s, q, l2, l1, t, first, last, src, ok, rev, ovr, pro, why}`; 400 rows per document | page |
| `groups` | `<gid>` | `{name, role: owner|member, folderId, myFolderId, members:[{email, folderId, shared}], settings:{min, kind, level, pro, excludeTags, block}, published:{fileId, at, count, rows}, synced, checked}` | page; Claude may `update` `settings` after the user confirms |
| `members` | `<gid>__<hash>__<part>` | a contributor's shared rows `{group, contributor, synced, rows:[{n, co, s, tags}]}`, 2,000 rows per part | page (Refresh) |
| `edits` | any id | the inbox: `{ops:[edit, …], note, created}`. The page applies and deletes each document | Claude |

## Index row fields

`s` score shown (override, imported or calculated; `null` = not enough evidence) · `q` quality (High, Medium, Low, Context only) · `l2` detailed relationship tags · `l1` Professional/Personal · `t` private tags · `first`/`last` first observed and last direct contact (YYYY-MM-DD) · `src` source keys · `ok` false = never share · `rev` true = possible duplicate awaiting review · `ovr` the user's own score · `pro` confirmed professional details · `why` the calculation in one line.

## Edits (the inbox)

Write one document per batch: `ArtifactData set` on `edits/<new id>` with

```json
{"note": "Tagged three former customers", "created": "2026-12-14", "ops": [
  {"pid": "p1x2y3", "op": "set", "fields": {"tags": ["Former customer"], "l2": ["Commercial"]}},
  {"pid": "p4k5", "op": "notSame", "others": ["p9z8"]},
  {"pid": "p4k5", "op": "merge", "others": ["p7q6"]},
  {"pid": "p4k5", "op": "pro", "fields": {"position": "CEO", "company": "Ironleaf", "roles": ["Leadership"], "industries": ["Cybersecurity"], "location": "Tel Aviv", "background": "…", "sources": ["https://…"]}}
]}
```

Ops: `set` (fields `n`, `co`, `role`, `note`, `context`, `l2`, `tags`, `ok`, `override`, `employment`), `merge`, `unmerge`, `notSame`, `later`, `pro`. `set` replaces the whole `tags` or `l2` list, so send the full list. `pro` from Claude always arrives as a suggestion; only the user can accept it on the page. The page applies edits when it is open (live) or the next time it opens, and records the result in `meta/state.inbox`.

`l2` values: Commercial, Investments, Colleagues, Advisors, Partnerships (Professional); Friends, Family, School, Hobbies (Personal).

## Working with the CLI

`scripts/orbit-cli.mjs` runs the same engine as the page on a folder that mirrors the database:

```bash
# pull everything Claude needs (ArtifactData writes <out_dir>/<collection>/<id>.json)
ArtifactData list collection=meta, obs, curated, groups, members with out_dir=<ws>
node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" build <ws>
node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" explain <ws> "Alex Morgan"
```

Use the CLI for exact answers (explanations, previews, Explore). Use the `index` collection alone for quick questions.
