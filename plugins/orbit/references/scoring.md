# Proximity score (orbit-score-v1)

A score is 0–100 and comes only from direct, two-way evidence: direct messages, and small meetings both people accepted. Saved contacts, LinkedIn connections, group chats and calendar invitations are context only and never raise a score.

| Component | Weight | How it is measured |
|---|---|---|
| Frequency | 25% | Days with direct contact per scanned year: 0→0, 1→10, 3→25, 6→40, 12→55, 24→70, 52→85, more→100. Needs at least 30 scanned days. |
| Recency | 20% | Days since last direct contact: 7→100, 30→90, 90→75, 180→60, 365→45, 730→30, 1825→15, older→5. |
| Reciprocity | 15% | Balance of sent and received (a small meeting counts both ways): one-way→0, otherwise 40 + 60 × smaller/larger. Needs 2+ interactions. |
| Interaction type | 20% | Average of contact days: meeting day 100, message day 70. |
| Longevity | 10% | Span from first to last contact: 10y→100, 5y→90, 3y→75, 1y→60, 6mo→40, 1mo→25, less→10. Needs 2+ days. |
| Channel diversity | 10% | Channels with direct contact: 1→35, 2→65, 3→85, 4+→100. |

Missing components give their weight to the others in 5-point steps, so weights always total 100.

**Caps.** One day of contact → at most 40. One-way contact → at most 45. Fewer than 4 days → at most 60. Fewer than 12 days, or no reciprocity → at most 80.

**Meetings.** A meeting counts only if it already happened, was not cancelled, had at most 4 people including you, you accepted or organised it, and the other person accepted. Everything else is an invitation (context only).

**Mail.** From you: 1–3 recipients. To you: at most 4 recipients in total. Newsletters, notifications, automated senders and promotions are skipped. Subjects and bodies are never read.

**Chats.** One-to-one messages count both ways. Group chat messages are context only.

**Quality.** High, Medium or Low from the amount of evidence; one step lower when a source was only partly scanned. "Context only" = no direct evidence.

**Shown score.** The user's own score (override) wins, then a score imported from an earlier Orbit file, then the calculated score. The calculated one is always kept and explained.
