---
name: explain-relationship
description: Explains why someone in Orbit has the proximity score they have, what evidence it rests on, and what would change it. Use for "why is Alex 84?", "why doesn't Sara have a score?", "explain my relationship with Priya", "why did Tom drop", "how is the score calculated".
---

# Explain a relationship

Rules: `${CLAUDE_PLUGIN_ROOT}/references/scoring.md`.

1. Find the person in the `index` (see `review-people`). The `why` field is the full calculation in one line, `q` is quality, `first`/`last` the first observed and last direct contact, `src` the sources, `ovr` the user's own score if set.
2. For more detail (components, caps, story), pull `meta`, `obs` and `curated` with `ArtifactData list … out_dir=<ws>` and run `node "${CLAUDE_PLUGIN_ROOT}/scripts/orbit-cli.mjs" explain <ws> "<name or id>"`.
3. Explain in plain words, in this order: the score and its quality; the two or three components that drive it; any cap that applied (one day, one-way, few days); what is missing (a source not scanned, a partial scan); and what would raise it (for example, two-way contact or scanning Calendar). If the user set their own score, say both numbers.
4. `null` score = no direct two-way evidence. Contacts, LinkedIn, group chats and invitations are context only. Say which of those the person appears in.

Never guess evidence that is not in the data, and never quote message content (Orbit does not store any).
