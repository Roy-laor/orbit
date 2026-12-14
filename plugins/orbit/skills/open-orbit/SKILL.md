---
name: open-orbit
description: Opens or creates the user's private Orbit dashboard (a map of who they know, with proximity scores). Use when the user says "open Orbit", "set up Orbit", "map my network", "map my entire professional network from the last five years", "show my universe", "update Orbit", or anything that needs the dashboard to exist first.
---

# Open Orbit

Orbit is one private Artifact page with its own database. Read `${CLAUDE_PLUGIN_ROOT}/references/environments.md` once if you are unsure what this environment can do.

## 1. Find the user's Orbit

Call `Artifact` with `action: "list"` and look for an artifact titled **Orbit**. If there is one, it is the user's dashboard: keep its URL for this conversation and go to step 3.

## 2. Create it (first time only)

1. Copy `${CLAUDE_PLUGIN_ROOT}/dashboard/orbit.html` into your scratchpad (the Artifact tool only publishes files from the working folder or the scratchpad). Do not edit it.
2. Publish it with `Artifact` (`action: "publish"`), `icon: "network"`, `description: "My private map of who I know."` and exactly these capabilities:

```json
{"db": {"rules": [{"path": "", "read": "owner", "write": "owner"}]},
 "mcp": {"servers": [
   {"server": "Gmail", "tools": ["search_threads", "get_thread"]},
   {"server": "Google Calendar", "tools": ["list_events"]},
   {"server": "Google Drive", "tools": ["create_file", "search_files", "download_file_content", "get_file_permissions", "share_file", "trash_file"]}]},
 "downloads": true, "sample": {}}
```

The rule keeps every document readable and writable by the owner only. Never loosen it.

If the `Artifact` tool is not available here, give the user the offline copy instead: `${CLAUDE_PLUGIN_ROOT}/dashboard/orbit-offline.html` (open it in a browser; data stays in that browser). Say that connectors and Drive sharing need the live dashboard.

## 3. Updating an existing Orbit

When the plugin's dashboard is newer than the published one (compare the `orbit-score-v1` engine and features the user mentions, or the user asks to update), `Artifact read` the live page first, then republish the copied file with that `url` and **no** `capabilities` (they carry forward). The database is untouched by a republish.

## 4. Guide the first run

Tell the user, briefly:
1. Fill in **Your details** (name, main email, other addresses and chat display names). These separate their own messages from other people's.
2. Pick a **time range**. Nothing is preselected. If the user already named one in chat ("last five years"), you may set it for them: `ArtifactData get meta/state`, then `update` with `{"period": "5"}` (`90`, `1`, `3`, `5`, `all`, or `custom` with `customStart`/`customEnd`) pinned to the version you read. If `meta/state` does not exist yet, ask them to open the page once first.
3. Go to **Sources**: Scan Gmail and Google Calendar (the page asks to use the connectors), and import exports (LinkedIn, Google or Apple contacts, WhatsApp, Instagram, Facebook). See the `map-sources` skill for export steps.

Then open the artifact with `Artifact action: "open"` so they see it. Keep your reply short: the link, the three steps, and that everything stays private to them.
