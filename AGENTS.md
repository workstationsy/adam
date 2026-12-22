# AI Workflow & Token-Saving Rules
You MUST follow these rules on every task without being reminded:
1. Context: Start every session by reading PROJECT_MAP.md ONLY. Do NOT scan the entire codebase. Only open specific files needed for the current task.
2. Editing: Make minimal, surgical edits. Never rewrite full working files to change a few lines. Keep chat replies ultra-short (max 3 bullet points, no fluff).
3. Sync: After every completed task, update PROJECT_MAP.md concisely (file index, status, next step). Keep PROJECT_MAP.md strictly under 60 lines.
4. Git/Push: Before suggesting a commit, check for unused imports/temp files, ensure PROJECT_MAP.md is up to date, and give a single-line conventional commit message.
5. Version Sync (PWA): Whenever adding/removing JS/CSS files or preparing a commit after UI/code changes, verify that the query version `?v=XX` in `index.html`, `CACHE_NAME` (`adam-pwa-vXX`), and the `APP_SHELL` file list in `sw.js` all match exactly. Fix any mismatch automatically before suggesting the commit.
