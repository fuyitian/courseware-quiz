# Collaboration Rules

Before any development, refactoring, bug fix or release, read [ARCHITECTURE.md](ARCHITECTURE.md) in full. This file is a long-term constraint for the project and must not be ignored after context compaction.

## Top-Priority Rules

1. Pure-frontend single-file app: no backend, no Qoder Sites database and no Server Functions.
2. Runtime dependencies must come only from the local `vendor/`; no third-party CDNs.
3. The API key is kept in memory by default; only after the user opts in is it stored in `localStorage`. Never store, back up or print the key; it may only go directly to the provider the user selected.
4. Region capture must show a real screenshot; extracted text is only used for the underlying text request and must not be shown as an editable excerpt.
5. Region chat order must be screenshot first, question text after; history keeps the screenshot and can enlarge it.
6. AI requests must not contain `image_url`, image data URLs or old screenshots; restored follow-up chat sends only the saved text context.
7. Screenshot failure must be reported explicitly and allow retry; never silently degrade to text mode.
8. Drag-select of text still uses text mode and must not be confused with the region screenshot mode.
9. Model output must be escaped first; never insert unprocessed model HTML directly.
10. Multiple rounds of the same chat window share one `threadId`; history is grouped by courseware and by conversation.
11. The right column is fixed at 420px; do not restore drag resize, the green resize line or the old word-book page.
12. Built-in samples must not auto-fill answers or auto-grade.
13. After editing `index.html`, sync `dist/index.html`; after publishing, verify the public hash and key behavior.
14. Only schedule shutdown when the user explicitly asks for it in the current task.

## Required After Changing Region Capture or AI History

```bash
node scripts/check_html.js
node scripts/qa_image_history_smoke.js
```

The tests must all pass:

- real screenshots succeed on the knowledge-point page and learning-path page;
- no extracted-text excerpt in history;
- both screenshot and extracted text are persisted;
- restored follow-up chat sends the saved extracted text;
- requests contain no image content;
- screenshot failure does not open text-only input mode.

## Test Browser Cache

Regression scripts connect to an already running Chrome via `127.0.0.1:9222`; they do not create profiles themselves. When manually starting headless Chrome, put `--user-data-dir` in the system temp directory (`os.tmpdir()` / `%TEMP%`), close the process and delete that directory afterward. Never create `.chrome-*` or `chrome-*profile` cache folders in the project directory or `scripts/`.

## Documentation Maintenance

When implementation, architecture, constraints, key line numbers or the release process change, update ARCHITECTURE.md in sync. Never overwrite the user's current explicit requirements with old memories.
