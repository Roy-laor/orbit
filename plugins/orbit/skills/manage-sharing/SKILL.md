---
name: manage-sharing
description: Previews and sets up what the user shares with a group in Orbit (names, companies, proximity and chosen tags through a private Google Drive folder), and explains exactly what members will see. Use for "preview sharing my professional connections above 70 with Friends, excluding current customers", "create a group with Dana and Sam", "what am I sharing with the Founders group", "withdraw my list", "stop sharing Alex".
---

# Manage sharing

Rules: `${CLAUDE_PLUGIN_ROOT}/references/group-sharing.md` and `references/privacy.md`.

## Preview (always first)

1. Find the Orbit artifact and the group: `ArtifactData list groups`. Match the group by name; if it does not exist, offer to create it on the page (My Orbit → Create a group).
2. Translate the request into settings: `min` (score floor), `kind` (`All`, `Professional`, `Personal`), `level` (0 no tags, 1 Professional/Personal, 2 detailed), `pro` (confirmed professional details), `excludeTags` (private tags never shared, e.g. "Current customer"), `block` (person ids left out).
3. Compute the exact rows: pull `meta`, `obs`, `curated` to `<ws>` with `out_dir`, then
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" preview <ws> --group "<name>" --min 70 --kind Professional --level 1 --exclude-tags "Current customer"`.
4. Show the user: how many people, the first rows (name, company, score, tags), who is left out and why (needs review, never share, no score, excluded tag), and what members will be able to see. Nothing is shared yet.

## Apply

Only after the user says yes to these settings: `ArtifactData get groups/<gid>`, then `update` `{"settings": {…}}` pinned to that version. Then tell them to open **My Orbit → Preview and publish**; the page shows the same preview and publishes to their Drive folder after they confirm (Drive asks for approval too).

Do not publish, share a folder, invite someone or withdraw a file from chat yourself, even if you have the Drive connector, unless the user explicitly asks you to do that specific action in chat and confirms the recipients. The page is the normal place for it.

## Withdraw / stop sharing someone

- One person: add their id to `settings.block` (or set `ok: false` through the edits inbox for every group), then republish from the page.
- Everything: My Orbit → group → Withdraw my file. Remind them that anyone who already downloaded the file keeps it.
