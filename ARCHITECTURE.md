# Courseware Quiz: Hard Requirements and Implementation Architecture

> Last verified: 2026-11-30
> Scope: all future development, refactoring, bug fixes, context compaction and releases of this project.
> Priority: the user's current explicit request > this document > old memories, old implementations and past conversation summaries.

## 1. Project Positioning

A pure-frontend study tool. The user pastes or uploads courseware, configures their own API key, and connects directly to the AI provider of their choice. The tool splits the courseware into hierarchical knowledge points and self-test questions, and adds review, wrong-answer reinforcement, AI Q&A, region-capture (screenshot) Q&A, dictionary lookup, a word book, a learning path and local data backup.

Public URL: <https://courseware-quiz-m9wg1y2b0x9.qoder.zone>

## 2. Non-Negotiable Hard Requirements

### H01: Pure Frontend and Deployment Boundary

- Do not write any backend code.
- Do not use the Qoder Sites database, Server Functions or any other server-side storage.
- All business data is stored locally in the browser; AI requests go directly from the browser to the user-selected provider.
- The main app stays a single file `index.html`, with CSS and business JavaScript inlined.
- `dist/index.html` is the published copy; after editing the app it must be synced, never only edit the root source.
- All runtime dependencies come from the local `vendor/`; do not introduce third-party CDNs.

### H02: API Key and Request Security

- The key is only kept in memory by default; never write it to the console, chat history, IndexedDB or backup files.
- Only when the user checks "remember key" is it written to `localStorage`; each provider uses a separate storage key.
- The key may only be sent in the `Authorization` header to the endpoint of the currently selected provider.
- Requests use `credentials: 'omit'` and `redirect: 'error'`; automatic redirects must not carry credentials.
- Never send the key to this tool's server, analytics services or any third-party relay.
- History and backups never store the API key.

### H03: Image/Text Boundary for Region-Capture Q&A

This is the highest-priority interaction constraint; later changes must not regress it:

1. **Region capture must produce a real screenshot.**
   - Use local `html2canvas` to capture the viewport, then crop to the selection rectangle as a PNG data URL.
   - Only after the screenshot succeeds may the region Q&A input area open.
2. **Show the image in the frontend, not the extracted text.**
   - The attachment area shows the screenshot; the extracted-text editor, character counter and label must be hidden.
   - Chat message order is: screenshot, screenshot tag, user question, AI answer.
   - AI history shows the screenshot, question and answer; the screenshot can be clicked to enlarge, with a close button in the top-right corner.
   - Extracted text may be stored in history for follow-up chat, but must never be rendered as a visible excerpt.
3. **The underlying request sends text only.**
   - The first region request may send the extracted text plus the question; all `messages[].content` must be strings.
   - Never send `image_url`, image data URLs, Base64 images or old screenshots.
   - Follow-up chat sends only the text context, never re-sends historical images.
4. **Screenshot failure must not degrade.**
   - If the screenshot library is missing, throws, or returns non-PNG, show an explicit "region screenshot failed, please retry" message.
   - Never silently open text-only mode, never pretend a screenshot exists.
5. **The two selection modes must be distinguishable.**
   - Drag-select (blue highlight) of text: keep the text-question mode.
   - Mouse region box selection: must use screenshot mode.
6. **Screenshot compatibility constraints.**
   - Do not use `color-mix()` or other styles that html2canvas 1.4.1 parses as the unsupported `color(srgb ...)`.
   - Accent transparent layers use the precomputed RGBA CSS variables from `applyAccentTintVars()`.

### H04: AI History and Follow-Up Chat

- Multiple messages in the same open chat window share one `threadId`, forming one conversation ordered by `round`.
- Do not split every message of the same window into separate history objects.
- History is grouped first by courseware `courseId`, then by conversation.
- Each conversation keeps Q&A chat cards, collapsed by default, expandable to show the answer and continue the conversation.
- When restoring history, the system prompt first contains a courseware background summary, then the most recent 5 Q&A rounds (at most 10 messages).
- For screenshot records, `excerpt` must keep the extracted text for the restored follow-up request; that field participates only in requests and search, never in visible excerpt rendering.
- Old screenshots are only for frontend review and must not re-enter the request payload.
- Save failure must honestly report "answer completed, but conversation history failed to save"; never pretend it was saved.

AI learning-plan history:

- `learningPaths` represents only the currently displayed path; `aiPaths` separately preserves AI path snapshots; `aiHistory` stores the planning text conversation.
- "Restore courseware order" deletes only the currently displayed path; it must not delete AI snapshots or planning history.
- Re-running AI planning must carry the saved text user/assistant history to keep refining the current knowledge-point path.
- Each course stores at most 12 planning messages; restoring a backup, refreshing the page and saving study progress must not clear these states.
- AI planning history must not contain images, PDF binaries or the API key.

### H05: Data and Privacy

- The IndexedDB database is named `courseware-quiz`, currently version 6.
- Object stores:
  - `records`: courseware decomposition results;
  - `srs`: spaced-repetition progress;
  - `qa`: AI Q&A history;
  - `vocab`: lookup and word-book records;
  - `knowledgeMap`: learning path, AI planning snapshots, planning history and progress;
  - `sourceFiles`: raw PDF binaries, linked to `records` via `recordId`.
- `records.source.files` stores only PDF metadata such as file name, size and `pdfAssetId`; ArrayBuffers may only be written to `sourceFiles`.
- A single raw PDF is limited to 20MB; all PDFs in one generation are limited to 40MB total; over the limit, text extraction and courseware generation still work, but the app must not pretend the raw PDF was kept.
- PDF binaries must not enter AI requests, JSON backups, logs or API key storage. Backups keep metadata references only and must not convert binaries to Base64.
- Deleting courseware history must delete the associated `sourceFiles` in the same transaction; reading assets must verify `recordId` ownership.
- History does not store the API key or the full raw courseware text.
- AI region records store at most 300 entries; a single compressed historical screenshot is at most 600000 characters.
- Backup import must validate format, size, image types and external links; reject SVG screenshots and external-link images.
- The word book uses lightweight local storage; do not restore the old standalone word-book page.

### H06: File Review and Request Content

- File review may only show text the browser can actually parse.
- A locally imported PDF that successfully kept its binary must show real pages in the original courseware view; it must not fake pages with extracted text.
- PDF.js parsing, Canvas rendering, zoom, paging and download all happen locally in the browser; no upload, no local OCR.
- If the raw PDF asset is missing, encrypted or fails to render, report an explicit error; never silently degrade to a text preview.
- Extracted text is only for AI requests and the default-collapsed supplementary content; it must not replace real PDF pages.
- The result page header must provide a "View original courseware" button before "Save PDF outline"; clicking it opens the original courseware view directly. The former score-status label becomes a visually hidden screen-reader live region and must not occupy visible space anymore.
- The original courseware view must allow downloading the original file locally: PDFs show the original pages and provide "Download original file"; locally parsed Word/PPTX provide "Download original file"; pasted text and text-only courseware provide "Download text". If the original file was not kept, state it clearly and never pretend it is downloadable.
- For cloud-parsed files, do not pretend to have previewed or extracted text.
- Wrong-answer drill sends only the selected wrong questions, correct answers, explanations, related knowledge points and necessary excerpts.
- Wrong-answer drill must not send the full raw courseware, the user's answers, recall input or the API key.
- Built-in samples must not auto-fill answers, auto-grade or directly show correct answers.

### H07: Rendering and XSS Safety

- Model output must be escaped first; never insert unprocessed HTML directly.
- Keep lightweight Markdown rendering: bold, italic, line breaks, inline code and code blocks.
- KaTeX uses `trust: false`; on parse failure fall back to escaped code text.
- Formulas must support `$...$`, `$$...$$`, `\[...\]`, `\(...\)` as well as bare KaTeX environments such as `cases`, `aligned`, `array`, common matrices and `gathered`; formulas in old history must also re-render on expand and on restored follow-up chat.
- Formulas must be tokenized as a whole before HTML escaping; code blocks and inline code are protected first and must not be mishandled by the formula regex.
- Mermaid uses `securityLevel: 'strict'`, lazily loaded on demand and with cached SVG.
- ECharts uses local dependencies; chart code must have a length limit.
- Formulas, code and charts use placeholder protection during Markdown processing so symbols are not swallowed early.
- Do not restore code-block highlighting, whole-sentence translation, bilingual comparison or UI i18n.

### H08: Export and Backup

- PDF export uses local jsPDF to generate the download directly, without the browser print dialog.
- JSON backup is for migrating study data and does not contain the API key.
- Check size and count limits before exporting a backup to avoid unusable oversized files.

### H09: Layout and Overlays

- The desktop right toolbar has a fixed width of 420px; no drag or keyboard resize.
- Width greater than 1040px: the 420px fixed right column sits beside the central study area.
- Width 861–1040px: a 420px non-modal overlay that does not shrink the central column, does not lock scroll, has no scrim and is closable.
- Width up to 860px: a full-width modal drawer that is closable; the overlay must not both shrink and cover the central column.
- Right-side tool cards and the lookup card keep a uniform size and position.
- When resizing across breakpoints, preserve the actual open state of the workspace and recompute modal attributes, scrim and central layout.
- Remove the green resize line in the middle of the right column.
- "Ask AI" and "AI History" must be official tabs inside `rightWorkspace`, statically embedded and side by side with the central study area; do not restore an independent AI overlay covering the central area.
- Show only one of AI chat and AI history; switching to another right-side tool collapses the current panel but keeps the conversation and filter context.
- The right toolbar, home page and word book overlays are mutually exclusive.
- The AI tab container has no ordinary card padding; the panel width must fill the available width of the right column, and flex children must not shrink to content.
- On an empty page, the right-column toggle must judge correctly and not mistake it for open.
- Tablet and phone must scroll; the page must not overflow horizontally.
- The right column structure is fixed: header and tabs do not scroll, `.workspace-body` fills the remaining height, and the inner `.workspace-panel` scrolls independently with `flex: 1 1 auto` + `overflow-y: auto`; do not use absolutely positioned panels or let panels stretch the side column by content. The right column container itself is `overflow: hidden`; phone/tablet drawer padding is 0.
- Non-AI tabs (import, history, recent Q&A, lookup) use `padding: 12px` on the panel and enable `scrollbar-gutter: stable`; cards drop their own padding and become transparent shells, with inner blocks using 14px horizontal padding, so card widths match across tabs.
- The AI tab (`ws-panel-plain`) has no padding or scrollbar gutter; the dialog fills the whole column.
- AI history uses a four-row grid: "header (title + count + clear/close) → search box → conversation list → bottom actions"; the list scrolls independently with `minmax(0,1fr)` and sits right under the search box; the bottom "New conversation / Capture courseware / Close" stays visible. The list is grouped by courseware; thread rows show the first-question title, latest time and round count; expanding shows Q&A per round with individual delete.
- The sub-page "Back to module" sits in the bottom floating study dock, in the same row as knowledge points, flashcard review, wrong-answer drill and original courseware; module home pages do not show a back button and do not repeat a back entry at the top.
- Main page navigation keeps global backtracking; returning to the original question, knowledge point or page must not lose context.

### H10: Old Implementations That Must Not Return

The following old IDs or old interactions must not be reintroduced:

- `vocabNav`
- `vocabView`
- `workspaceTabVocab`
- `dictPopover`
- `aiFab`
- `navReplacement`

Also do not restore:

- the top-bar "focus mode" button and its `focus-mode` layout that hides navigation and the bottom study dock;
- the old standalone word-book page;
- the native browser text-selection popover covering the lookup;
- the old knowledge mind-map main screen;
- any compatibility mode that turns region screenshots back into text-only display.

### H11: Execution and Shutdown

- Schedule shutdown only when the user explicitly asks for it in the current task.
- Do not carry over shutdown plans already executed in the past.
- Self-check after changes; when delivering publicly, sync `dist`, publish and verify the actual public version.

## 3. Current Directory Structure

```text
project root/
├── index.html                      main app: structure, styles, business logic
├── dist/
│   ├── index.html                  published copy
│   ├── assets/                     static assets
│   └── vendor/                     local runtime dependencies
├── vendor/                         development source dependencies
│   ├── html2canvas.min.js          region screenshot
│   ├── katex/                      formula rendering
│   ├── mermaid/                    flow chart and mind-map code rendering
│   ├── echarts/                    data charts
│   ├── pdf.min.js / pdf.worker.min.js   PDF text extraction and original page rendering
│   ├── cmaps/ / standard_fonts/       PDF.js local character maps and standard fonts
│   ├── mammoth.browser.min.js      Word parsing
│   ├── jspdf.umd.min.js            PDF export
│   └── jszip.min.js                ZIP parsing
├── scripts/
│   ├── check_html.js               HTML, script syntax and static reference checks
│   ├── qa_image_history_smoke.js    region screenshot, history, follow-up and privacy regression
│   ├── pdf_preview_smoke.js         original PDF rendering, storage, restore and delete regression
│   ├── knowledge_map_smoke.js       AI planning history, restore order and backup regression
│   ├── c_layout_smoke.js            desktop, phone and main layout regression
│   ├── navigation_workspace_smoke.js navigation and right workspace regression
│   ├── lookup_smoke.js              lookup and word-book regression
│   └── ...                          other historical regression scripts and screenshot outputs
├── ARCHITECTURE.md                 this document
└── <site-name>.qoder.site          Qoder Sites publication descriptor
```

## 4. Current Implementation Architecture

### 4.1 App State and Local Storage

- Page runtime state is centralized in the in-memory `state` object.
- IndexedDB connects through the `openDB()` singleton; version upgrades happen in `onupgradeneeded`.
- `localStorage` stores API endpoint settings, the optional key, the word book, quick tools and some UI preferences.
- Key read, write and delete are centralized in functions such as `onRememberChange()`.

### 4.2 AI Request Pipeline

1. The user selects provider, endpoint and model.
2. The browser uses `fetch()` to connect directly to the OpenAI-compatible `/chat/completions` endpoint.
3. `requestJsonContent()` handles SSE streaming reads, non-streaming JSON compatibility, timeouts and errors.
4. Normal courseware decomposition builds requests with `buildCoursewarePrompt()` and `buildSourceUserContent()`.
5. AI Q&A builds the system prompt and text context with `selectionAskSystemPrompt()` and `recentQaHistory()`.
6. Model output is safely rendered by `renderInline()` before display.

### 4.3 Region Screenshot Pipeline

```text
user box selection
  → finishRegionSelection()
  → extractRegionText()        extract text by DOM coordinates
  → captureSelectionRegion()   html2canvas + crop PNG
  → screenshot failed: report error and stop, do not open text mode
  → screenshot ok: open attachment area, show image only
  → sendSelectionAsk()
      ├─ frontend: appendChatMessage() shows screenshot + question
      ├─ request:  <selected_excerpt> extracted text + question
      └─ history:  saveQaRecord() saves screenshot, question, answer, threadId, excerpt
```

Key implementations:

- `extractRegionText()`: walks text nodes and uses `Range.getClientRects()` plus per-character rectangles to test whether the center point lies inside the selection region.
- `captureSelectionRegion()`: captures the viewport, aligns the cloned layout by `clientWidth/clientHeight`, crops and outputs PNG.
- `finishRegionSelection()`: strictly validates PNG; no degradation on failure.
- `sendSelectionAsk()`: splits displayed image and request text into two independent data streams.
- `clearSelectionAttachment()`: clears one-time attachments only after the request snapshot and history text context are safely preserved.

### 4.4 AI History Grouping and Restore

- `saveQaRecord()`: sanitizes and writes one Q&A round.
- `qaThreadGroups()`: groups by `courseId::threadId`, ordered by `round`.
- `qaCourseGroups()`: then groups by courseware.
- `buildQaHistoryEntry()`: renders screenshot, question and collapsed answer; region records do not render `excerpt`.
- `continueQaThread()`: restores the thread, courseware summary and the most recent 5 rounds of text context.
- `qaRestoredUserContent()`: wraps historical extracted text back into `<selected_excerpt>` without images.
- `openQaHistory()`: reads, groups and displays local history.

### 4.5 Content Rendering

The execution order of `renderInline()` must keep the following safety boundary:

1. Protect code blocks, chart blocks and inline code.
2. Placeholder and render formulas as a whole in the order `\[...\]`, `\(...\)`, `$$...$$`, `$...$`, bare KaTeX environments, to avoid delimiter nesting conflicts.
3. HTML escape.
4. Apply bold, italic and line breaks.
5. Restore protected nodes.

The current AI answer, the partial answer after stopping, expanded historical answers and old answers after restored follow-up chat must all go through `renderInline()`. History stores raw text only, never rendered HTML; formula display must not change the region-request boundary of sending text only.

Mermaid and ECharts hydrate asynchronously in placeholder nodes to avoid reloading or re-executing on every re-render.

### 4.6 Learning Path

- `showLearningPath()` enters the learning path view.
- The path organizes stages by prerequisite relations, with states not started, in progress, needs reinforcement and completed.
- Learning path state is stored in the IndexedDB `knowledgeMap` object store.
- `learningPaths`, `aiPaths`, `aiHistory` and `pathProgress` are stored separately; `knowledgeMapSnapshot()` sanitizes and persists them uniformly.
- `requestLearningPath()` sends the recent text history and current knowledge-point list to the model; on success it updates the displayed path, the AI snapshot and the text history together.
- "Restore courseware order" keeps AI snapshots and history and only switches the displayed path back to courseware order.
- Backup import merges learning path, AI snapshot, history and progress, not only the currently displayed path.
- The old knowledge mind-map main screen has been removed; do not reconnect it.

### 4.7 Right Toolbar and Bottom Study Dock

- `setWorkspaceTab()` allows only six tabs: `import`, `history`, `chat`, `qa-history`, `qa`, `lookup`; the original `qa` tab means "recent Q&A", and the full conversation history uses `qa-history`.
- On init, move `selectionAskDialog` and `qaHistoryDialog` into `workspacePanelChat` and `workspacePanelQaHistory` respectively, keeping DOM IDs and existing event bindings.
- `activateWorkspaceTab()` restores or creates the current chat and opens full history; `openWorkspace()` opens the right column and activates the corresponding tool, no longer opening the AI panel by closing the right column.
- `setWorkspaceTab()` closes the corresponding panel and keeps context when leaving an AI tab; during switching it increments `qaHistoryLoadId` to prevent stale async reads from overwriting a new tab or focusing a hidden input.
- `isWorkspaceOpen()` checks both page state and `workspace-collapsed` to avoid misjudging an empty page.
- `updateWorkspacePresentation()` sets modal semantics by the 1040px and 860px breakpoints; `setImportOpen()` syncs scrim, central column and toggle state.
- Desktop width is controlled by `--workspace-width: 420px`; do not save the user's dragged width.
- The right column header is fixed; `.workspace-panel` scrolls independently in both side-by-side and overlay modes; tablet touch must not break.
- The study tools header and six tabs stay compact and must not squeeze the visible panel area.
- "Ask AI" in the right column uses a fixed, non-scrolling bottom input area (single-line fixed-height text box, quick questions and action buttons always visible); only the chat log above scrolls; the standalone floating Q&A panel keeps its original behavior.
- When no course is loaded and only "import settings" is shown, the right column may only occupy the available viewport height; content scrolls inside the panel; the side column must not grow with settings content and, with scroll locked, fail to reach the bottom actions.
- The AI panel uses `position: static`, `inset: auto`, `height/width: 100%`, removing the standalone overlay's max size, margins, border and shadow.
- `hasVisibleOpenDialog()` treats only `dialog[open]` with actual layout as a visible dialog, so hidden embedded panels do not block global shortcuts.
- After closing the image lightbox opened from chat or history, return to the original AI tab, not another tool.
- `setDockActive()` controls the visibility of the bottom back button and highlights the study entries; `dockBack` returns to the current module.

### 4.8 Original PDF Storage and Rendering

```text
select PDF
  → extractPdfText()        local PDF.js text extraction, keep the limited ArrayBuffer
  → prepareAttachments()    text goes into the request, PDF does not enter AI messages
  → generation succeeds
      ├─ records.source.files store pdfAssetId / pdfSize metadata
      └─ sourceFiles          store the ArrayBuffer separately
  → original courseware
      ├─ prefer this session's in-memory pdfData
      ├─ otherwise read IndexedDB by pdfAssetId + recordId
      ├─ PDF.js Canvas renders real pages
      └─ extracted text goes into default-collapsed details
```

- PDF.js uses the local worker, cmaps and standard fonts, with `isEvalSupported` disabled.
- Paging, zoom and window resize redraw serially; related controls are disabled during rendering, and leaving the view cancels tasks and releases the document and object URL.
- After refresh, restore from `sourceFiles`; JSON backup does not carry PDF binaries.
- The raw PDF stays only in the current browser and is not promised to migrate across devices.

## 5. Key Implementation Locations

Line numbers are based on the 2026-11-30 version; update them if they change after refactoring:

| Feature | Location |
| --- | --- |
| Single-file entry and theme variables | `index.html:1` |
| Bottom "back to module" button | `index.html:3155` |
| IndexedDB version and storage limits | `index.html:3916` |
| Right toolbar toggle check | `index.html:5714` |
| Bottom study dock state | `index.html:5730` |
| Right column breakpoints and modal attributes | `index.html:5761` |
| Right column open, scrim and layout | `index.html:5774` |
| Theme transparent color variables | `index.html:5849` |
| Safe content rendering and formula placeholders | `index.html:5974` |
| Courseware decomposition prompt | `index.html:6721` |
| AI request and SSE | `index.html:6745` |
| Region system prompt | `index.html:13662` |
| Region send and request split | `index.html:7726` |
| DOM text extraction | `index.html:7936` |
| Screenshot and crop | `index.html:8010` |
| Screenshot success/failure boundary | `index.html:8065` |
| PDF text extraction and binary retention | `index.html:8496` |
| Attachment and PDF request split | `index.html:8793` |
| AI learning path rendering | `index.html:11182` |
| AI learning path planning and history reuse | `index.html:11376` |
| Learning path entry | `index.html:11446` |
| Original PDF page rendering | `index.html:11526` |
| Original courseware view | `index.html:11710` |
| IndexedDB connection and setup | `index.html:12984` |
| PDF asset write and ownership check | `index.html:13073` |
| Courseware record save | `index.html:13114` |
| Single Q&A round save | `index.html:13534` |
| Conversation grouping | `index.html:13698` |
| Courseware grouping | `index.html:13719` |
| Courseware summary and background system prompt | `index.html:13744` |
| History card rendering | `index.html:13844` |
| History follow-up chat | `index.html:13767` |
| History panel read | `index.html:14002` |
| Right column tab switching | `index.html:5723` |
| Right column tool activation | `index.html:5744` |
| Ask AI embed and open | `index.html:7618` |
| Visible dialog check | `index.html:7382` |
| Image lightbox tab restore | `index.html:7480` |
| Backup import | `index.html:17676` |
| API key input sync | `index.html:18250` |
| Key remember toggle | `index.html:18270` |
| Bottom back event | `index.html:18403` |

## 6. Regression Verification

### 6.1 Static Check

```bash
node scripts/check_html.js
```

Must confirm: inline script syntax passes, DOM ID references are valid, local static assets exist.

### 6.2 Region, History and Follow-Up Regression

Browser regression uses the Chrome DevTools Protocol and needs the local Chrome `9222` debug port.

```bash
node scripts/qa_image_history_smoke.js
```

This test must cover:

- real screenshots on the knowledge-point page and learning-path page;
- the extracted-text editor hidden;
- image before question in chat messages;
- requests contain no `image_url` or `data:image/`;
- both screenshot and extracted text saved to history;
- no extracted-text excerpt in history;
- after restoring history, extracted text enters the follow-up request;
- follow-up chat does not re-send old screenshots;
- screenshot enlarge and close;
- screenshot failure does not open text mode;
- multiple rounds in the same window share one `threadId`;
- Ask AI and AI History both embedded in `rightWorkspace`, showing the corresponding tab;
- the phone AI history fills the drawer width, no horizontal page overflow;
- backup rejects SVG and external-link images;
- history write failure is reported honestly;
- current chat, expanded history and restored follow-up all render backslash delimiters, dollar delimiters and bare `cases` formulas;
- formula rendering does not execute malicious model HTML; formula commands in code blocks stay literal.

Public regression:

```bash
QA_BASE_URL=https://courseware-quiz-m9wg1y2b0x9.qoder.zone node scripts/qa_image_history_smoke.js
```

### 6.3 Other Regressions

When changing layout, right column, lookup or navigation, run by scope:

```bash
node scripts/c_layout_smoke.js
node scripts/navigation_workspace_smoke.js
node scripts/lookup_smoke.js
node scripts/knowledge_map_smoke.js
node scripts/pdf_preview_smoke.js
```

`knowledge_map_smoke.js` must confirm: restoring courseware order does not delete AI snapshots and history; the second planning carries the previous round's text; history survives refresh; backup restores paths and progress; history is sanitized to at most 12 entries with alternating user/assistant.

`pdf_preview_smoke.js` uses a programmatically built real two-page PDF and a local Mock SSE, never a real model; must confirm real non-empty Canvas rendering, zoom and paging, download of the original binary, `records` and `sourceFiles` separation, refresh restore, backup without binaries, explicit errors on missing assets, and history deletion cleaning assets in sync.

`c_layout_smoke.js` must confirm the result page header "View original courseware" button sits before "Save PDF outline" and opens the original courseware view directly, original courseware text can be downloaded locally, and the score status is still announced by the screen reader.

`c_layout_smoke.js` and `navigation_workspace_smoke.js` must confirm: six official tabs, 420px desktop side-by-side, 861–1040px non-modal overlay, up to 860px modal drawer, open state preserved across breakpoints, independent scrolling and mutually exclusive overlays. When no course is loaded, the desktop "import settings" panel must scroll to the last action such as "Decompose and generate questions", and the side column bottom edge must not exceed the viewport. Ask AI and AI History must be inside `rightWorkspace`, statically positioned and filling the available right column width; on desktop the left edge must not be earlier than the central column's right edge; on tablet must not shrink the central column or lock scroll; on phone must not overflow horizontally. Right column inner panels (header, tabs, `.workspace-panel:not([hidden])`, AI history panel) widths must match the right column; the four desktop tool cards (import, course history, recent Q&A, lookup) must have consistent left/right margins (allowing ≤24px scrollbar gutter difference). At the tablet breakpoint, right column content must scroll independently by touch; before testing, provide a local static server on port 4173 and make the headless Chrome visible viewport height match the emulated height (`Emulation.setVisibleSize`).

### 6.4 Release Acceptance

1. Run static checks and the browser regressions for the affected scope.
2. Sync `cp index.html dist/index.html`.
3. Compare the SHA-256 of source and published copy.
4. Through Qoder Sites, prepare, publish and verify status for the existing site.
5. Fetch the public HTML and confirm its SHA-256 matches `dist/index.html`.
6. Run key browser regressions against the public URL.
7. Report release complete only after everything passes.

## 7. Checklist for Future Changes

- [ ] Does it touch the H03 region screenshot boundary? If so, must run `qa_image_history_smoke.js`.
- [ ] Does it add colors, gradients, shadows or theme styles? Check for `color-mix()`.
- [ ] Does it change history? Confirm screenshots still show, excerpts stay hidden, text context still continues the conversation.
- [ ] Does it change requests? Confirm all messages remain text and old screenshots are not re-sent.
- [ ] Does it change API config? Confirm the key is not stored, not backed up, not forwarded.
- [ ] Does it change model output rendering? Confirm escape-first and no direct model HTML insertion.
- [ ] Does it change layout? Confirm six tabs, Ask AI and AI History embedded in the right column, 420px desktop side-by-side, 861–1040px non-modal overlay, up to 860px modal drawer, independent scrolling and mutually exclusive overlays.
- [ ] Does it change bottom navigation? Confirm the back button only shows on sub-pages and sits in the study dock row.
- [ ] Does it change PDFs? Confirm real pages, separate binary storage, refresh restore, backup exclusion and delete cleanup.
- [ ] Does it change samples? Confirm no auto-fill answers and no auto-grading.
- [ ] Does it change the main app? Confirm syncing `dist/index.html`.
- [ ] Does it need release? Confirm public hash and actual behavior both pass.
- [ ] Have line numbers, architecture or constraints in this document been updated?
