---
name: map-sources
description: Helps the user add sources to Orbit — connect Gmail and Google Calendar, export and import LinkedIn, Google Contacts, Apple Contacts, WhatsApp, Instagram and Facebook data — and imports export files the user hands to Claude. Use for "add my LinkedIn", "how do I export WhatsApp", "scan my email", "import these contacts", "why is Gmail only partly scanned", or when a user drops an export file into the chat.
---

# Map sources

Sources and rules are in `${CLAUDE_PLUGIN_ROOT}/references/sources.md`. Scoring rules are in `references/scoring.md`. Privacy rules in `references/privacy.md` always apply.

## Connectors (Gmail, Google Calendar)

The dashboard scans these itself, month by month, newest first, and saves progress after every month. Tell the user to open **Sources** and choose **Scan** (or **Resume scan**). They approve connector access in the page. Pausing is safe; a later scan replaces the same months instead of adding to them.

If a scan stopped: the card shows why. `server_not_connected` / reconnect messages mean the connector needs (re)connecting in claude.ai Settings → Connectors. "Partial" means some months are not covered yet; scores from that source are marked one quality step lower until it finishes.

Do not run large Gmail or Calendar scans from chat yourself; the page does it with resume and progress.

## Export files

Give the user the export steps for the source they ask about (from `sources.md`), including the link. Then they import the file on the **Sources** tab (ZIP files are fine). Contacts and LinkedIn exports have no interaction dates: tick "Include contacts" / "Include connections made before the time range" to bring them in as context.

## When the user gives you the file in chat

Only in an environment with a shell (Claude Code or the desktop app). Otherwise ask them to import it on the page.

1. Pull the workspace: `ArtifactData list` with `out_dir` for `meta` and `obs` (page through with `query.cursor` until no `next_cursor`) into a new scratchpad folder `<ws>`.
2. Import: `node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" import <ws> <source> <file…>` where source is `linkedin`, `google-contacts`, `calendar`, `gmail`, `whatsapp`, `apple-contacts`, `instagram` or `facebook`. Add `--include-undated` only if the user wants undated contacts. The output lists the changed documents.
3. Write each changed document back with `ArtifactData batch` (at most 50 per call), `file_path: <ws>/<collection>/<id>.json`. Add `"_id": "<id>"` to obs documents first (a one-line `node -e` or `jq` edit). Pin existing documents with `if_version`; for `obs` documents marked `(delete)`, use `op: "delete"`.
4. Tell the user to reload the page. Never paste file contents into the chat or into another service.

## Answering "what is in my sources"

Read `meta/state.scans` for coverage per source id (0 LinkedIn, 1 Google Contacts, 2 Calendar, 3 Gmail, 4 WhatsApp, 5 Apple Contacts, 6 Instagram, 7 Facebook, 8 Imported).
