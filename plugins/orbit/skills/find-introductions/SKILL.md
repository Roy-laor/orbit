---
name: find-introductions
description: Searches what the user's Orbit groups shared to find who can introduce them to someone, and drafts the intro request. Use for "who in my Orbit can introduce me to a cybersecurity CEO?", "who knows someone at Northstar?", "find me a path to a GovTech sales leader", "draft an intro request to Theo".
---

# Find introductions

1. Find the Orbit artifact. Pull the group lists: `ArtifactData list members` (with `out_dir=<ws>` when large) and `list groups` for group names. If there are none, say so and point to **My Orbit → Refresh** (or creating/joining a group).
2. Turn the request into criteria: `{"titles": [], "roles": [], "industries": [], "companies": [], "locations": []}`. Shared tags look like `Position: CEO`, `Role: Engineering`, `Industry: Cybersecurity`, `Location: Tel Aviv`. Use short words likely to appear there.
3. Run the same search the page uses:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" explore <ws> --criteria '<json>' --me <ws>`
   (pull `meta`, `obs`, `curated` into the same `<ws>` for `--me`, so existing relationships are flagged). Without a shell, match the rows yourself with the same rules below.
4. Report each match: name and company, which criteria were **confirmed** by shared tags and which were **not confirmed**, every path (through whom, their proximity, which group), strongest path first. Same name at different companies = possibly different people; never merge them. If the user already knows the person, say so first.
5. Offer a short intro request to the strongest path, in the user's voice, that they copy and send themselves. Never send it for them.

Only names, companies, scores and shared tags exist in group lists. Do not look people up on the web from here unless the user asks (that is `enrich-profiles`, for the user's own contacts).
