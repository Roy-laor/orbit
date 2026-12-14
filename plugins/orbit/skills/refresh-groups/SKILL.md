---
name: refresh-groups
description: Refreshes the lists other members shared in the user's Orbit groups, checks who has access to a group folder, and reports problems (duplicate files, malformed CSVs, someone who withdrew, unexpected access). Use for "refresh my groups", "did Theo share his list", "who can see the Friends folder", "why is Lena missing from Explore".
---

# Refresh groups

Rules: `${CLAUDE_PLUGIN_ROOT}/references/group-sharing.md`.

## Normal path: the page

Tell the user to open **My Orbit** and choose **Refresh** on the group. The page lists the group folder through the Drive connector, downloads each `Orbit--<Group>--<Person>.csv`, validates it, stores it for Explore, and drops lists of people who withdrew. Warnings appear on the group card. **Check who has access** compares the folder's permissions with the invited members.

## From chat (read-only)

If the user asks you to check without opening the page:
1. `ArtifactData list groups` to get `folderId` and the expected members, and `list members` to see what is loaded (contributor, `synced` date, row count).
2. With the Google Drive connector: `search_files` with `'<folderId>' in ancestors and trashed = false` (`excludeContentSnippets: true`) to see which contributor files exist and when they changed; `get_file_permissions` on `folderId` to see who has access.
3. Report: who shared and when, who has not, files that break the naming rule or look duplicated ("(1)" copies), and any access beyond the invited members.

Do not download members' files into the chat unless the user asks; never change permissions or delete files from chat without the user's explicit yes for that action.
