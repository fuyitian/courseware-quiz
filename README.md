# Courseware Quiz — 课件拆解自测器

Turn a lecture deck into a complete study loop: key points → quizzes → wrong answers → spaced-repetition flashcards → learning path.

**Live demo:** https://courseware-quiz-m9wg1y2b0x9.qoder.zone

[中文介绍](#中文) ↓

---

## What it is

A single-file, pure-frontend web app. Paste or upload your courseware, and it splits the material into layered study modules and self-test questions. There is no backend, no sign-up and no account — everything runs in your browser.

- **Bring your own key (BYOK).** AI requests go directly from your browser to the provider you choose (DeepSeek, OpenAI, or any OpenAI-compatible endpoint). The API key stays in memory by default; it is only saved to `localStorage` if you explicitly check that option, and it is stored per provider.
- **Local-first parsing.** Text-based PDF / DOCX / PPTX are parsed in the browser (PDF.js text layer, Mammoth, JSZip) — no upload needed for those. Scanned PDFs and images are not OCR'd locally.
- **Knowledge points first.** The model first writes `sections[].points[]` (key point + explanation + example + source), then generates questions linked back to those points.
- **Study loop.** Knowledge points ↔ questions, wrong-answer drill, similar-question practice, timed mock exams, spaced-repetition flashcards (SRS in IndexedDB), and a learning path with per-module progress.
- **Exports.** PDF outline (saved directly, no print dialog), JSON backup, CSV, Anki and Quizlet data.
- **Privacy.** No analytics, no external CDN, no server-side logs. History stores results only — never your key, original courseware or request bodies.

## Features

| Area | What you get |
| --- | --- |
| Import | Paste text, drop PDF / DOCX / PPTX, or load a built-in sample without any API key |
| Parsing | Local text extraction with page / slide markers; optional cloud parsing for figures (DeepSeek official only) |
| Generation | Two-phase: knowledge points with explanations and examples, then questions linked to them |
| Question types | Single choice, multiple choice, true/false, fill-in-the-blank |
| Practice | Closed-book answering, manual reveal, wrong-answer review, "redo" one question, similar-question generation |
| Review | Spaced-repetition flashcards, timed mock exam, learning path states (not started / in progress / needs review / done) |
| AI chat | Selection-based Q&A (region screenshot + text), multi-turn threads grouped by courseware, resumable history |
| Utils | English–Chinese lookup with a bundled 50k dictionary, word book, data import/export |

## Run locally

The app is plain static files — no build step.

```bash
npm start          # serves the project on http://127.0.0.1:4173
```

Or use any static server, e.g. `python -m http.server 4173`. Opening `index.html` via `file://` also works but some browser APIs (IndexedDB, local dictionary fetch, PDF preview) may be restricted.

For production, deploy the `dist/` directory to any static host (GitHub Pages, Netlify, Nginx). Keep `vendor/` and `assets/dict/` alongside `index.html`.

## Project layout

```
index.html        # the whole app (HTML + inline CSS + inline JS)
dist/             # published copy: dist/index.html + assets + vendor
vendor/           # bundled browser libs (KaTeX, Mermaid, ECharts, PDF.js, Mammoth, JSZip, jsPDF, html2canvas)
assets/dict/      # bundled ECDICT dictionary (50k entries, MIT)
scripts/          # checks, smoke tests, local server
```

## Scripts

```bash
node scripts/check_html.js          # syntax, DOM id and local asset checks
node scripts/serve.js               # same as npm start
node scripts/check_ignore.js        # preview what git would commit
```

Regression smoke tests (`scripts/*_smoke.js`) drive a headless Chrome over CDP on port `9222`; start Chrome with `--remote-debugging-port=9222` first.

## Notes

- No local OCR: scanned PDFs and images rely on an optional cloud parse (DeepSeek official endpoints only).
- Model output is escaped before rendering; raw HTML from the model is never injected.
- `index.html` is the source of truth — after edits, copy it to `dist/index.html` before publishing.

## License

Bundled third-party libraries keep their own licenses (see `vendor/licenses/` and `vendor/NOTICE.txt`). The dictionary is derived from ECDICT (MIT).

---

<a id="中文"></a>

## 中文简介

「课件拆解自测器」是一个打开就能用的网页工具：把课件变成“知识点讲解 + 自测题 + 错题 + 复习卡 + 学习路径”的一套学习闭环。

- **纯前端，无后端**：不用注册，拆解结果、学习进度和 AI 对话历史都存在你自己的浏览器里。
- **自带 Key**：AI 部分用你自己的 API Key，浏览器直连你选择的服务商（DeepSeek / OpenAI / 任意 OpenAI 兼容接口），默认只存内存。
- **本地解析**：文字版 PDF / DOCX / PPTX 在浏览器本地提取文字，不上传。
- **先理解再自测**：先生成带讲解和例子的知识点，再按知识点出题；错题可回链知识点并针对性重练。
- **持续复习**：闪卡（间隔重复）、模拟考试、学习路径进度；可导出 PDF 提纲、JSON 备份、CSV、Anki、Quizlet。
- **本地运行**：`npm start` 后打开 http://127.0.0.1:4173 ；发布时部署 `dist/` 目录即可。
