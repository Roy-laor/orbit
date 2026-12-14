---
name: enrich-profiles
description: Looks up public professional details (current position, company, role, industry, location) for people in the user's own Orbit, with the user's consent per batch, and sends them to the dashboard as suggestions to accept or reject. Use for "look up professional details for Alex Morgan in Orbit", "enrich my top 20 contacts", "add industries to my professional connections".
---

# Enrich profiles

1. Find the Orbit artifact and the people: from the user's request or the `index` (for example top scored Professional contacts without `pro`). Skip `ok: false` people and anyone with `rev: true` (identity not settled).
2. **Ask first.** List the names (at most 20 per batch) and say: you will search the public web for each name and company; nothing from their private data is sent except the name and company in search queries; results arrive as suggestions on the page. Continue only on a clear yes.
3. For each person, search the web. Accept a result only when name **and** company (or a unique profile) match. Record `position`, `company`, `roles` (short functional words such as Engineering, Sales, Leadership), `industries` (such as Cybersecurity, Private Equity, GovTech), `location`, a one-line `background`, and the `sources` (https URLs) you relied on. If unsure, leave the person out and say so.
4. Write one edits batch: `ArtifactData set edits/<new id>` with `note` and ops `{"pid": "<id>", "op": "pro", "fields": {…}}`. They always arrive as suggestions.
5. Tell the user to open each profile (or My Universe → Needs review) and Accept or Reject. Only accepted details can be shared with groups, and only if the group setting allows it.
