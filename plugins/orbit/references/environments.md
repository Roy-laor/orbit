# Where Orbit runs and what works directly

| Interaction | Live dashboard (claude.ai or the desktop app, published Artifact) | Offline copy (`dashboard/orbit-offline.html` in a browser) | In chat with Claude |
|---|---|---|---|
| Your details, time range | Direct | Direct | Direct (Claude updates `meta/state` when you state them) |
| Gmail and Calendar | Direct: page scans through your connectors with progress and resume | File handoff: import MBOX / ICS exports | Guidance; Claude does not run large scans in chat |
| LinkedIn, contacts, chats, Instagram, Facebook | Direct: import files on Sources | Direct: import files | File handoff: in Claude Code or the desktop app Claude can import a file you give it with the CLI and write it into the dashboard |
| Scores, stories, explanations | Direct | Direct | Direct from the index; exact breakdown via the CLI |
| Corrections, tags, same-person decisions | Direct | Direct | Direct through the edits inbox; applied when the page is open or next opens |
| Professional details from the web | Suggestions appear for you to accept | Accept/reject only (no web) | Claude searches after you approve a batch, then sends suggestions |
| Group create, invite, publish, withdraw, check access | Direct via the Google Drive connector, each action confirmed | File handoff: Save CSV, put it in the shared folder yourself | Preview and settings; Claude acts on Drive only when you ask for that specific action |
| Refresh group lists | Direct | File handoff: load the CSVs you downloaded | Read-only status check |
| Explore and intro drafts | Direct (natural language with `sample`, keywords without) | Direct (keywords) | Direct (CLI or rows) |
| Backup / restore | Direct (save a JSON file) | Direct | — |

## Notes

- **Privacy of the live database.** Rules give read and write to the owner only. Sharing the artifact link lets others open the page, but they see an empty workspace of their own—not your data.
- **Each friend has their own Orbit.** The plugin publishes a separate dashboard in each person's account the first time they run "open Orbit".
- **Claude in chat** reads the database with the ArtifactData tool. It writes changes only to the `edits` inbox (and settings you asked for), never to your evidence directly, except when importing a file you handed it.
- **Changes Claude makes while the page is open** are picked up live (inbox, time range, details, group settings). After Claude imports a file, reload the page.
- **The CLI** (`scripts/orbit-cli.mjs`) needs Node 18+ and a shell (Claude Code or the desktop app). On claude.ai, Claude answers from the index instead.
