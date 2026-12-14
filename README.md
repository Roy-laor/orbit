# Orbit

Orbit is a Claude plugin that maps who you know. It reads your own exports and connectors (Gmail, Google Calendar, LinkedIn, Google and Apple contacts, WhatsApp, Instagram, Facebook), scores each relationship from direct two-way evidence, explains every score, and lets you share a filtered list with a small group through a private Google Drive folder, so friends can find introductions through each other.

Everything lives in your own Claude account: a private dashboard whose database only you can read.

## Quick start (about 10 minutes)

1. **Install.** In Claude, add this repository as a plugin marketplace and install **orbit**:
   - Claude Code / desktop app: `/plugin marketplace add Roy-laor/orbit` then `/plugin install orbit@orbit`.
   - Or ask your admin to add it for your organization.
2. **Connect** Gmail, Google Calendar and Google Drive in claude.ai → Settings → Connectors (optional, but the best experience).
3. **Say "Open Orbit".** Claude publishes your private dashboard and opens it.
4. **Your details and time range.** Enter your name, your email addresses, and choose how far back to look (nothing is preselected).
5. **Sources.** Scan Gmail and Calendar, and import any exports you have (the Sources tab links to each export page).
6. **Review.** Open *My Universe → Needs review* and decide which same-name records are the same person.
7. **Share (optional).** *My Orbit → Create a group*, invite a few friends by email, preview, publish. Friends install Orbit, join with the folder link, and publish their own lists.
8. **Explore.** Ask "Who can introduce me to a cybersecurity CEO?" on the Explore tab or in chat.

Things to try in chat: "Map my professional network from the last five years", "Who do I know in private equity?", "Which former customers have I lost touch with?", "Why is Alex 84?", "Preview sharing my professional connections above 70 with Friends, excluding current customers".

## Privacy in one paragraph

Orbit never stores message text, subjects or event titles. Your dashboard's database is readable only by you, even if you share the link. Group files contain only name, company, score and the tags you choose. People awaiting identity review, people you mark "never share", and people with no evidence are never shared. Every Drive action asks first. Claude reads your data only when you ask in chat.

## Offline copy

No Artifacts where you are? Open `plugins/orbit/dashboard/orbit-offline.html` in a browser. It keeps data in that browser, imports the same files, and saves group CSVs for you to share by hand.

## Repository

```
.claude-plugin/marketplace.json     marketplace entry
plugins/orbit/
  .claude-plugin/plugin.json
  skills/                           open-orbit, map-sources, review-people, explain-relationship,
                                    manage-sharing, refresh-groups, find-introductions, enrich-profiles
  dashboard/orbit.html              the dashboard published as your Artifact (built)
  dashboard/orbit-offline.html      the same page as a standalone file
  src/                              template.html, engine.js (shared logic), app.js (page)
  scripts/orbit-cli.mjs             the engine on the command line, used by Claude in chat
  scripts/build.mjs                 builds dashboard/ from src/
  scripts/make-synthetic.mjs        synthetic fixtures; scripts/demo.mjs two-contributor demo
  references/                       data model, scoring, sources, sharing, privacy, environments
  tests/                            node --test tests/engine.test.mjs
  examples/                         demo output (fictional people only)
```

Development: `node plugins/orbit/scripts/build.mjs` after editing `src/`, and `cd plugins/orbit && node --test tests/engine.test.mjs`.
