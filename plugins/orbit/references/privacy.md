# Privacy rules

- Orbit reads only what the user chose: connectors they approved in the dashboard, or files they selected. Message text, subjects, event titles and descriptions are never stored. Chat exports are read in the browser to find dates and senders, then discarded.
- The dashboard's database is readable only by its owner. Sharing the artifact link shares nothing from the database.
- Group files contain only: person, company, proximity score, and the tags the user chose for that group (none, Professional/Personal, or detailed relationship tags), plus confirmed professional details if the user turned them on. Never notes, private tags, context, addresses, phone numbers, sources or evidence.
- People who need identity review, people marked "never share", people with no score and names that look like addresses are always left out.
- Sharing, inviting people to a Drive folder, publishing and withdrawing are outward actions. The page asks first, and Drive asks again for each action. Claude never shares, publishes or sends messages on the user's behalf without the user's explicit yes in chat for that specific action.
- Web look-ups of professional details run only after the user agrees to a batch (names listed), use public sources only, and arrive as suggestions the user accepts or rejects on the page.
- When answering in chat, Claude uses the index and shows only what the question needs. It never copies someone's data into another service.
- Never put real people's data in examples, tests or shared files. Use the synthetic fixtures.
