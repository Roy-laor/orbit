# Group sharing

## Layout in Google Drive

```
Orbit – Friends/            owner: the creator · members: reader
  Maya Rivers/              member Maya: writer
    Orbit--Friends--Maya Rivers.csv
  theo/                     member Theo: writer
    Orbit--Friends--Theo Grant.csv
```

The creator's page creates the folder and one subfolder per member with the Google Drive connector, shares the group folder as **reader** and each subfolder as **writer** with that member only. Google emails each member an invitation. A member joins by pasting the folder link into My Orbit → Join a group and choosing their subfolder. Every Drive action is confirmed on the page and approved by the Drive connector.

## The file

`Orbit--<Group>--<Person>.csv`, UTF-8 with BOM, columns `person,company,proximity,tags`. Tags hold either Professional/Personal (level 1) or detailed relationship tags (level 2), never both, plus confirmed `Position:`, `Role:`, `Industry:`, `Location:` tags when the group allows professional details. Cells that start like a spreadsheet formula are escaped. Rows with an address or link are rejected when read.

Publishing creates a new file and moves the previous one to the trash (the connector can change only files it created). Withdrawing moves the file to the trash; members stop seeing it at their next Refresh, but copies already downloaded remain.

## What is always left out

Needs-review people, never-share people, people with no score, people with an excluded private tag or blocked for this group, names that look like addresses or numbers.

## Refresh

Lists every `Orbit--<Group>--*.csv` under the group folder, ignores the user's own and "(1)" duplicates, validates each, stores the rows for Explore (2,000 rows per stored part) and forgets contributors whose file disappeared.

## Explore

Searches the stored rows by criteria (titles, roles, industries, companies, locations; or free text). Each result shows confirmed and not-confirmed criteria and every path (contributor, their score, group). Same name at different companies stays separate. A person the user already knows is flagged privately. With the `sample` capability the page asks Claude to turn the question into criteria; only the question text is sent.
