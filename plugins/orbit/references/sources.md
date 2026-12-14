# Sources

| Id | Source | How it gets in | What Orbit keeps | Counts toward the score |
|---|---|---|---|---|
| 3 | Gmail | Connector scan on the page (month by month, resumable), or a Takeout MBOX file | sender, recipients, date per message; display names | Direct mail only: from you to 1–3 people, or to you with at most 4 recipients. Bulk, automated and promotional mail skipped. |
| 2 | Google Calendar | Connector scan on the page, or an ICS export | date, attendees and their responses | Past, not cancelled, at most 4 people, both accepted. Others are invitations (context only). |
| 0 | LinkedIn | Connections.csv from "Download your data" (ZIP is fine) | name, profile URL, company, position, connected date, email when present | Context only. The connection date respects the time range unless "include older connections" is ticked. |
| 1 | Google Contacts | Google CSV or vCard export | name, emails, phones, company, title | Context only. No dates, so imported only with all history or "Include contacts". |
| 5 | Apple Contacts | vCard export | same as Google Contacts | Context only. |
| 4 | WhatsApp | "Export chat → Without media", one TXT (or ZIP) per chat | sender display name and date per message; text is read in the browser and discarded | One-to-one chats count; group chats are context only. Needs your WhatsApp display name in Your details. |
| 6 | Instagram | Accounts Center → Export your information → Messages → JSON | sender and date per message | One-to-one threads count; groups are context. |
| 7 | Facebook | Accounts Center → Export your information → Messages → JSON | sender and date per message | Same as Instagram. |
| 8 | Earlier Orbit / Network Builder | JSON file | saved scores, tags, notes | Saved scores are shown as imported scores; the calculation is kept separately. |

## Export steps (give these to the user)

- **LinkedIn**: linkedin.com/mypreferences/d/download-my-data → request the archive that includes connections → download the ZIP from LinkedIn's email → Sources → LinkedIn → Choose files.
- **Google Contacts**: contacts.google.com on a computer → select contacts → Export → Google CSV.
- **Apple Contacts**: icloud.com/contacts or the Contacts app → select → Export vCard.
- **Gmail without the connector**: takeout.google.com → Deselect all → Mail → choose labels → export → download the ZIP.
- **Google Calendar without the connector**: Google Calendar settings → Import & export → Export.
- **WhatsApp**: in a chat, More → Export chat → Without media. Repeat per chat. First add your WhatsApp display name under Your details, and tick "month first" if your phone shows US dates.
- **Instagram / Facebook**: Accounts Center → Your information and permissions → Export your information → Messages → All time → JSON → no media. Import the ZIP, or the extracted folder with "Choose folder".

## Identity

Records join only on reliable identifiers: email address (Gmail dot and plus variants included; Gmail search results that drop dots still match), phone number (last 10 digits), LinkedIn profile URL. A matching name alone never merges two records: they are flagged "Needs review" (with "Likely the same" when the company or work email domain agrees) and stay out of anything shared until the user decides. Chat exports carry no addresses, so a WhatsApp contact and an email contact with the same name always need one confirmation.

## Coverage

Every scan or import records which dates it covered. Re-importing or re-scanning replaces those dates for that stream, so nothing is counted twice. Several exports of the same source combine by the daily maximum. A scan that has not finished is "partial", shown on the Overview and lowering quality by one step.
