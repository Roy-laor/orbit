---
name: review-people
description: Answers questions about the user's Orbit network and makes corrections they ask for — who they know at a company or in an industry, who they have lost touch with, which former customers went quiet, tagging people, fixing names or companies, and deciding whether two records are the same person. Use for "who do I know in private equity?", "which former customers have I lost touch with?", "tag these people as colleagues", "Alex at Northstar and Alex Morgan are the same person", "show people I need to review".
---

# Review people

Data layout: `${CLAUDE_PLUGIN_ROOT}/references/data-model.md`. Privacy: `references/privacy.md`.

## Read

1. Find the Orbit artifact (`Artifact list`, title **Orbit**).
2. Read the index: `ArtifactData list` on `index` (one document per 400 people; use `out_dir` when there are more than two). Each row: `id, n, co, role, s, q, l2, l1, t, first, last, src, ok, rev, ovr, pro, why`.
3. Answer from the rows. Examples:
   - *Who do I know in private equity?* Match `co`, `role`, `pro` (Industry/Position), `l2` (Investments) and `t`. Say which field matched; a company name alone is a guess, so say so.
   - *Which former customers have I lost touch with?* Rows whose `t` contains "Former customer", sorted by `last` (oldest first), with the date of last direct contact. No `last` = never seen in the scanned sources.
   - *Who needs review?* `rev: true` (possible same person), plus suggestions waiting on the page.
4. Keep answers short: name, company, score, and the one fact that answers the question. Offer the page for details. Never list private notes unless the user asks about that person.

If the index is missing or older than the user's latest import, ask them to open the page once (it rebuilds the index), or pull the workspace and run `node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" build <ws>` / `find <ws> <text>`.

## Change (only what the user asked for)

Write an edits batch to the inbox (format in `data-model.md`): `ArtifactData set` on `edits/<short new id>` with a `note` saying what changed. The page applies it when it is open or next opens and shows the result under Sources → Changes from Claude.

- Tags and relationships: `set` with the **full** new `tags` or `l2` list (read the current one from the index first).
- Company, role, name, note, context, never-share (`ok: false`), own score (`override`, or `null` to clear).
- Same person: `merge` (`pid` + `others`). Only when the user confirms; a matching name is never enough on its own. Different people: `notSame`. Not sure: `later`.

Before a batch that touches more than 10 people, list them and ask. Afterwards, say what you sent and that it applies when the page is open.
