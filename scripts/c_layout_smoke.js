const fs = require('fs');
const path = require('path');

const baseUrl = process.argv[2] || 'http://127.0.0.1:4173/index.html';
const outputDir = process.argv[3] || path.join(__dirname, 'c-layout-shots');
const failures = [];
const exceptions = [];
const consoleErrors = [];
let seq = 0;
let ws;
let targetId;

function check(condition, message) {
  if (!condition) failures.push(message);
}

async function cdp(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 15000);
    ws.send(JSON.stringify({ id, method, params }), error => {
      if (error) { clearTimeout(timer); reject(error); }
    });
    pending.set(id, { resolve, reject, timer });
  });
}
const pending = new Map();

async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception || {}).description);
  return result.result.value;
}

async function waitFor(expression, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for: ' + expression);
}

async function navigateFresh() {
  await cdp('Network.enable');
  await cdp('Network.setCacheDisabled', { cacheDisabled: true });
  let observed = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const navigationUrl = new URL(baseUrl);
    const marker = Date.now() + '-' + Math.random().toString(36).slice(2);
    navigationUrl.searchParams.set('_qa', marker);
    await cdp('Page.navigate', { url: navigationUrl.toString() });
    await waitFor('location.search.includes("_qa=' + marker + '") && document.readyState === "complete" && !!document.getElementById("workspaceToggle")');
    await evaluate('localStorage.clear()');
    const resetUrl = new URL(baseUrl);
    resetUrl.searchParams.set('_reset', marker);
    await cdp('Page.navigate', { url: resetUrl.toString() });
    await waitFor('location.search.includes("_reset=' + marker + '") && document.readyState === "complete" && !!document.getElementById("workspaceToggle")');
    observed = await evaluate('({ href: location.href, title: document.title, rightWorkspace: !!document.getElementById("rightWorkspace"), layout: !!document.querySelector(".layout") })');
    if (observed.rightWorkspace && observed.layout) return;
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 750));
  }
  throw new Error('Current C layout was not served after three fresh requests: ' + JSON.stringify(observed));
}

async function screenshot(name) {
  const result = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputDir, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function setViewport(width, height, mobile = false) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  // Headless Chrome keeps the last window size as the visible viewport; align it so innerHeight matches the emulated height.
  await cdp('Emulation.setVisibleSize', { width, height });
  await cdp('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
}

async function touchSwipe(x, fromY, toY) {
  await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: fromY, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  for (let step = 1; step <= 15; step++) {
    await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: fromY + (toY - fromY) * step / 15, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await new Promise(resolve => setTimeout(resolve, 350));
}

async function touchDragHorizontal(x, y, deltaX) {
  await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 2, radiusX: 4, radiusY: 4, force: 1 }] });
  for (let step = 1; step <= 10; step++) {
    await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + deltaX * step / 10, y, id: 2, radiusX: 4, radiusY: 4, force: 1 }] });
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await new Promise(resolve => setTimeout(resolve, 200));
}

async function pressEscape() {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}

(async () => {
  fs.mkdirSync(outputDir, { recursive: true });
  const created = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then(response => response.json());
  targetId = created.id;
  ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') consoleErrors.push(message.params.args.map(arg => arg.value || arg.description).join(' '));
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');
  await setViewport(1440, 1000);
  await navigateFresh();

  check(await evaluate('!document.getElementById("vocabNav") && !document.getElementById("vocabView") && !document.getElementById("dictPopover")'), 'Legacy dictionary and wordbook pages must stay removed');
  check(await evaluate('!document.getElementById("aiFab")'), 'Floating AI button must be removed');
  check(await evaluate('Array.from(document.querySelectorAll("[data-workspace-tab]")).map(button => button.dataset.workspaceTab).join(",") === "import,history,chat,qa-history,qa,lookup"'), 'Drawer must expose import, course history, AI chat, full AI history, recent QA and lookup');
  check(await evaluate('getComputedStyle(document.getElementById("rightWorkspace")).display === "none"'), 'Tool workspace must start as a closed drawer');
  check((await evaluate('getComputedStyle(document.querySelector(".layout")).gridTemplateColumns')).startsWith('196px'), 'Desktop rail must be widened to 196px');
  check(await evaluate('Array.from(document.querySelectorAll("[data-quick-tool]")).map(button => button.dataset.quickTool).join(",") === "lookup,wordbook,knowledge"'), 'Quick tools must show the default lookup, wordbook and knowledge actions');
  check(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Desktop empty state must not overflow horizontally');
  await screenshot('01-desktop-empty');

  await evaluate('document.getElementById("quickToolsSettings").click()');
  await waitFor('document.getElementById("quickToolsDialog").open');
  await evaluate(`(() => {
    document.querySelectorAll('#quickToolOptions input').forEach(input => { input.checked = ['wordbook', 'exam'].includes(input.value); });
    document.getElementById('quickToolsSave').click();
  })()`);
  check(await evaluate('Array.from(document.querySelectorAll("[data-quick-tool]")).map(button => button.dataset.quickTool).join(",") === "wordbook,exam"'), 'DIY settings must update the visible quick tools');
  const quickReloadUrl = new URL(baseUrl);
  quickReloadUrl.searchParams.set('_quick', String(Date.now()));
  await cdp('Page.navigate', { url: quickReloadUrl.toString() });
  await waitFor('location.search.includes("_quick=") && document.readyState === "complete" && !!document.getElementById("workspaceToggle")');
  check(await evaluate('Array.from(document.querySelectorAll("[data-quick-tool]")).map(button => button.dataset.quickTool).join(",") === "wordbook,exam"'), 'Quick tool preferences must survive reload');

  await evaluate('document.getElementById("workspaceToggle").click()');
  await waitFor('document.body.classList.contains("import-open")');
  check(await evaluate('getComputedStyle(document.getElementById("rightWorkspace")).display === "flex"'), 'Import drawer must open on desktop without a course');
  const emptyImportScroll = await evaluate(`(() => {
    const panel = document.getElementById('workspacePanelImport');
    panel.scrollTop = 0;
    const before = panel.scrollTop;
    panel.scrollTop = panel.scrollHeight;
    const submit = Array.from(panel.querySelectorAll('button')).find(button => button.textContent.trim() === '拆解并出题');
    const panelRect = panel.getBoundingClientRect();
    const submitRect = submit ? submit.getBoundingClientRect() : null;
    return {
      before,
      after: panel.scrollTop,
      overflowY: getComputedStyle(panel).overflowY,
      panelBottom: panelRect.bottom,
      viewportHeight: innerHeight,
      submitBottom: submitRect ? submitRect.bottom : Infinity
    };
  })()`);
  check(emptyImportScroll.overflowY === 'auto' && emptyImportScroll.after > emptyImportScroll.before, 'Import settings must scroll before a course is loaded');
  check(emptyImportScroll.panelBottom <= emptyImportScroll.viewportHeight + 1 && emptyImportScroll.submitBottom <= emptyImportScroll.panelBottom + 1, 'Import settings must keep its final actions reachable inside the viewport');
  await evaluate('document.getElementById("workspacePanelImport").scrollTop = 0');
  await evaluate('document.getElementById("workspaceTabHistory").click()');
  check(await evaluate('!document.getElementById("workspacePanelHistory").hidden && document.getElementById("workspacePanelImport").hidden'), 'Drawer tabs must switch panels');
  await evaluate('document.getElementById("workspaceToggle").click()');
  await waitFor('!document.body.classList.contains("import-open")');
  check(await evaluate('!document.body.classList.contains("import-open")'), 'Top workspace button must close an open drawer without changing its tab');
  await evaluate('document.getElementById("workspaceToggle").click()');
  await waitFor('document.body.classList.contains("import-open")');
  check(await evaluate('!document.getElementById("workspacePanelHistory").hidden && document.getElementById("workspaceTabHistory").getAttribute("aria-selected") === "true"'), 'Reopening the drawer must restore the previous tab');
  await evaluate('document.getElementById("importClose").click()');
  check(await evaluate('!document.body.classList.contains("import-open")'), 'Drawer close button must close the drawer');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  check(await evaluate('!!document.querySelector("[data-home-action=\\"wordbook\\"]") && !!document.querySelector("[data-home-action=\\"quick-tools\\"]") && !document.querySelector("[data-home-action=\\"vocab\\"]") && !document.getElementById("navReplacement") && !document.getElementById("workspaceTabVocab")'), 'Feature list must expose the new wordbook and DIY settings without restoring legacy pages');
  await screenshot('05-feature-list');
  await evaluate('document.getElementById("homeClose").click()');
  await evaluate('document.querySelector(".demo-load").click()');
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');
  check(await evaluate('!document.getElementById("learningDock").hidden'), 'Learning dock must appear with a course');
  check(await evaluate('Array.from(document.querySelectorAll("#studyNav .nav-module")).every(button => { const text = button.querySelector(".nav-text"); return text && getComputedStyle(text).display !== "none" && button.querySelector(".nav-title").textContent.trim().length > 0; })'), 'Desktop module navigation must display module numbers and names');
  check(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Desktop course must not overflow horizontally');
  await screenshot('02-desktop-course');

  await evaluate('if (!document.body.classList.contains("import-open")) document.getElementById("workspaceToggle").click()');
  await waitFor('document.body.classList.contains("import-open")');
  await evaluate('document.getElementById("workspaceTabImport").click()');
  await waitFor('!document.getElementById("workspacePanelImport").hidden');
  const desktopWorkspace = await evaluate(`(() => {
    const drawer = document.getElementById('rightWorkspace');
    const center = document.querySelector('.center-col');
    const drawerRect = drawer.getBoundingClientRect();
    const centerRect = center.getBoundingClientRect();
    const x = centerRect.left + Math.min(80, centerRect.width / 2);
    const y = Math.min(innerHeight - 100, centerRect.top + 180);
    const hit = document.elementFromPoint(x, y);
    const scrimStyle = getComputedStyle(document.getElementById('importScrim'));
    return {
      drawerWidth: drawerRect.width,
      drawerLeft: drawerRect.left,
      centerRight: centerRect.right,
      gap: drawerRect.left - centerRect.right,
      centerWidth: centerRect.width,
      centerHit: hit ? hit.id || hit.className || hit.tagName : '',
      centerBlockedByDrawer: !!hit && !!hit.closest('#rightWorkspace'),
      centerBlockedByScrim: !!hit && !!hit.closest('#importScrim'),
      scrimPointerEvents: scrimStyle.pointerEvents,
      scrimBackdrop: scrimStyle.backdropFilter,
      bodyOverflow: getComputedStyle(document.body).overflow,
      role: drawer.getAttribute('role'),
      ariaModal: drawer.getAttribute('aria-modal'),
      hasResizeHandle: !!document.getElementById('workspaceResizeHandle') || !!document.querySelector('.workspace-resize-handle')
    };
  })()`);
  check(desktopWorkspace.gap >= 20, 'Open desktop workspace must leave a visible gap beside the course content');
  check(desktopWorkspace.centerWidth > 500 && !desktopWorkspace.centerBlockedByDrawer && !desktopWorkspace.centerBlockedByScrim, 'Course content must remain visible and interactive beside the workspace');
  check(desktopWorkspace.scrimPointerEvents === 'none' && desktopWorkspace.scrimBackdrop === 'none' && desktopWorkspace.bodyOverflow === 'visible', 'Desktop workspace must not blur, block or lock the page');
  check(!desktopWorkspace.role && !desktopWorkspace.ariaModal, 'Side-by-side desktop workspace must not claim modal semantics');
  check(!desktopWorkspace.hasResizeHandle, 'Desktop workspace must stay fixed at 420px without a resize handle');

  const selectedText = await evaluate(`(() => {
    const node = document.querySelector('#resultSection .module-pane:not([hidden])') || document.querySelector('#resultSection');
    if (!node) return '';
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  })()`);
  const clipboardWorkspace = await evaluate(`(text => {
    const copyData = new DataTransfer();
    copyData.setData('text/plain', text);
    let copyBlocked = true;
    document.addEventListener('copy', function (event) { copyBlocked = event.defaultPrevented; }, { once: true });
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: copyData, bubbles: true, cancelable: true }));
    const input = document.getElementById('lookupInput');
    input.focus();
    const pasteData = new DataTransfer();
    pasteData.setData('text/plain', text);
    let pasteText = '';
    let pasteBlocked = true;
    let pasteReachedInput = false;
    input.addEventListener('paste', function (event) {
      pasteReachedInput = event.target === input;
      pasteText = event.clipboardData.getData('text/plain');
      pasteBlocked = event.defaultPrevented;
    }, { once: true });
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: pasteData, bubbles: true, cancelable: true }));
    return {
      copyBlocked,
      pasteBlocked,
      pasteReachedInput,
      pasteMatches: pasteText === text,
      anchorInCourse: document.querySelector('#resultSection').contains(window.getSelection().anchorNode)
    };
  })(${JSON.stringify(selectedText)})`);
  check(selectedText.length > 0 && !clipboardWorkspace.copyBlocked && !clipboardWorkspace.pasteBlocked && clipboardWorkspace.pasteReachedInput && clipboardWorkspace.pasteMatches && clipboardWorkspace.anchorInCourse, 'Course selection and clipboard events must remain usable while the workspace is open');
  await evaluate('document.getElementById("lookupInput").value = ""; document.getElementById("workspaceTabImport").click(); window.getSelection().removeAllRanges()');

  const beforeCenterScroll = await evaluate('scrollY');
  let afterCenterScroll = beforeCenterScroll;
  for (let attempt = 0; attempt < 4 && afterCenterScroll <= beforeCenterScroll; attempt += 1) {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: desktopWorkspace.centerRight - 80, y: 650, deltaX: 0, deltaY: 320 });
    await new Promise(resolve => setTimeout(resolve, 250 + attempt * 100));
    afterCenterScroll = await evaluate('scrollY');
  }
  check(afterCenterScroll > beforeCenterScroll, 'Course page must keep scrolling while the workspace is open');

  await evaluate('document.getElementById("rightWorkspace").scrollTop = 0');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: desktopWorkspace.drawerLeft + 100, y: 650, deltaX: 0, deltaY: 320 });
  await new Promise(resolve => setTimeout(resolve, 350));
  check(await evaluate('document.querySelector(".workspace-panel:not([hidden])").scrollTop > 50'), 'Workspace content panel must keep scrolling independently beside the course');

  await screenshot('03-desktop-workspace-fixed');
  await evaluate('document.getElementById("importClose").click()');
  await waitFor('!document.body.classList.contains("import-open")');
  check(await evaluate('!document.getElementById("workspaceResizeHandle") && !document.querySelector(".workspace-resize-handle")'), 'Closing the workspace must not restore a resize handle');

  await evaluate(`(() => {
    const pane = document.querySelector('.module-pane:not([hidden])');
    const reset = Array.from(pane.querySelectorAll('.q-actions button')).find(button => button.textContent === '重答');
    reset.click();
    const options = pane.querySelectorAll('.options input[type="radio"]');
    if (options[0]) options[0].click();
    const check = Array.from(pane.querySelectorAll('.q-actions button')).find(button => button.textContent === '对答案');
    check.click();
  })()`);
  await waitFor('!document.getElementById("dockWrong").disabled');
  check(await evaluate('document.getElementById("dockWrong").disabled === false'), 'Wrong-answer dock action must enable after an incorrect answer');
  await evaluate('document.getElementById("dockWrong").click()');
  await waitFor('document.getElementById("practiceDialog").open');
  check(await evaluate('document.getElementById("practiceDialog").open'), 'Wrong-answer dock action must open the practice dialog');
  await evaluate('document.getElementById("practiceX").click()');

  await evaluate(`(() => {
    const pane = document.querySelector('.module-pane:not([hidden])');
    const reset = Array.from(pane.querySelectorAll('.q-actions button')).find(button => button.textContent === '重答');
    reset.click();
    const options = pane.querySelectorAll('.options input[type="radio"]');
    if (options[1]) options[1].click();
    const check = Array.from(pane.querySelectorAll('.q-actions button')).find(button => button.textContent === '对答案');
    check.click();
  })()`);
  await waitFor('document.querySelector(".module-pane:not([hidden]) .question").textContent.includes("回答正确")');
  await evaluate(`(() => {
    const pane = document.querySelector('.module-pane:not([hidden])');
    Array.from(pane.querySelectorAll('.q-actions button')).find(button => button.textContent === '重答').click();
  })()`);
  check(await evaluate('(() => { const question = document.querySelector(".module-pane:not([hidden]) .question"); return question.querySelectorAll(".options input:checked").length === 0 && !question.textContent.includes("回答正确"); })()'), 'Resetting a judged answer must clear both the selection and old feedback');

  await evaluate(`(() => {
    document.querySelectorAll('#studyNav .nav-module')[1].click();
    document.getElementById('tab-1-quiz').click();
  })()`);
  await waitFor('!document.querySelector(\'.module-pane[data-module-index="1"]\').hidden && document.getElementById("tab-1-quiz").getAttribute("aria-selected") === "true"');
  await evaluate('document.getElementById("dockKnowledge").click()');
  await waitFor('!document.getElementById("knowledgeBase").hidden');
  check(await evaluate('(() => { const button = document.getElementById("dockBack"); return !button.hidden && button.getBoundingClientRect().width > 0 && button.textContent.includes("返回模块") && !document.querySelector("#knowledgeBase [data-back-to-module]"); })()'), 'Knowledge view must show return-to-module in the bottom dock without a duplicate top button');
  await evaluate('document.getElementById("dockBack").click()');
  await waitFor('document.getElementById("knowledgeBase").hidden && !document.getElementById("resultSection").hidden');
  check(await evaluate('(() => { const nav = document.querySelectorAll("#studyNav .nav-module")[1]; return nav.classList.contains("is-active") && nav.getAttribute("aria-current") === "true" && document.getElementById("tab-1-quiz").getAttribute("aria-selected") === "true" && !document.querySelector(\'.module-pane[data-module-index="1"]\').hidden; })()'), 'Return button must restore the previous module and its selected tab');

  await evaluate('document.getElementById("dockSource").click()');
  await waitFor('!document.getElementById("sourceView").hidden');
  check(await evaluate('!document.getElementById("dockBack").hidden && !document.querySelector("#sourceView [data-back-to-module]")'), 'Source view must use the shared bottom-dock return button');
  await evaluate('document.getElementById("dockBack").click()');
  await waitFor('document.getElementById("sourceView").hidden && !document.getElementById("resultSection").hidden');

  check(await evaluate(`(() => {
    const button = document.getElementById('viewSource');
    const exportLeft = document.getElementById('exportPdf').getBoundingClientRect().left;
    return !!button && !button.disabled && button.getBoundingClientRect().left < exportLeft;
  })()`), 'Result actions must replace the score text with a visible view-source button before the PDF export');
  await evaluate('document.getElementById("viewSource").click()');
  await waitFor('!document.getElementById("sourceView").hidden && document.getElementById("sourceView").getBoundingClientRect().top < innerHeight');
  check(await evaluate('(() => { const view = document.getElementById("sourceView"); const rect = view.getBoundingClientRect(); return rect.top < innerHeight && rect.bottom > 0 && document.getElementById("dockSource").classList.contains("is-active"); })()'), 'View-source button must open the original courseware in view');
  check(await evaluate('Array.from(document.querySelectorAll("#sourceBody a.source-download-button")).some(link => link.download === "课件文字.txt" && link.href.startsWith("blob:"))'), 'Original courseware text must be downloadable locally');
  check(await evaluate('document.getElementById("score").getAttribute("role") === "status" && getComputedStyle(document.getElementById("score")).width === "1px"'), 'Grading status must stay announced as a screen-reader live region');
  await evaluate('document.getElementById("dockBack").click()');
  await waitFor('document.getElementById("sourceView").hidden && !document.getElementById("resultSection").hidden');

  await evaluate('document.getElementById("dockReview").click()');
  await waitFor('!document.getElementById("reviewView").hidden');
  await screenshot('05-desktop-review');
  check(await evaluate('(() => { const button = document.getElementById("dockBack"); return !button.hidden && button.getBoundingClientRect().width > 0 && button.textContent.includes("返回模块") && !document.querySelector("#reviewView [data-back-to-module]"); })()'), 'Flashcard review must show return-to-module in the shared bottom dock');
  await evaluate('document.getElementById("dockBack").click()');
  await waitFor('document.getElementById("reviewView").hidden && !document.getElementById("resultSection").hidden');
  check(await evaluate('document.querySelectorAll("#studyNav .nav-module")[1].classList.contains("is-active")'), 'Returning from flashcards must restore the previous module');

  await evaluate(`(() => {
    const host = document.createElement("span");
    host.id = "selfCheckSelection";
    host.textContent = "studies";
    document.getElementById("resultSection").appendChild(host);
    const range = document.createRange();
    range.selectNodeContents(host);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  })()`);
  await evaluate('new Promise(resolve => setTimeout(resolve, 600))');
  check(await evaluate('!document.getElementById("dictPopover") && !document.querySelector("[id*=\\"dict\\"]")'), 'Selecting an English word must not trigger dictionary UI');
  await evaluate('document.getElementById("selfCheckSelection").remove()');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector("[data-home-action=\\"exam\\"]").click()');
  await waitFor('!document.getElementById("examView").hidden');
  await evaluate('document.querySelector("#examSetup .btn-primary").click()');
  await waitFor('!document.getElementById("examRun").hidden && document.getElementById("examList").children.length > 0');
  check(await evaluate('document.getElementById("examClock").textContent.includes("剩余")'), 'Exam must start its timer and render questions');
  await evaluate('window.confirm = () => true; document.getElementById("examSubmit").click()');
  await waitFor('!document.getElementById("examResult").hidden');
  await evaluate('document.getElementById("examExit").click()');
  await waitFor('!document.getElementById("resultSection").hidden');
  check(await evaluate('!document.getElementById("focusToggle")'), 'Focus mode control must be removed');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector("[data-home-action=\\"ai\\"]").click()');
  await waitFor('document.getElementById("selectionAskDialog").open');
  check(await evaluate('document.getElementById("selectionAskDialog").open'), 'Feature-list AI action must remain available in the C layout');
  await evaluate('document.getElementById("selectionAskX").click()');

  const backupCheck = await evaluate(`(async () => {
    const originalCreate = URL.createObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    let backupBlob = null;
    let downloads = 0;
    URL.createObjectURL = blob => { backupBlob = blob; return originalCreate.call(URL, blob); };
    HTMLAnchorElement.prototype.click = function () { if (this.download) { downloads++; return; } return originalClick.call(this); };
    try {
      localStorage.setItem('courseware-quiz.wordbook.v1', JSON.stringify([{ word: 'study', phonetic: '/ˈstʌdi/', meaning: '学习；研究', pos: '名词 / 动词', definition: 'Applying the mind to learning.', addedAt: Date.now() }]));
      document.getElementById("exportJson").click();
      document.getElementById("exportJson").click();
      for (let i = 0; i < 100 && (document.getElementById("exportJson").disabled || !backupBlob); i++) await new Promise(resolve => setTimeout(resolve, 50));
      if (!backupBlob) return { exported: false, error: document.getElementById('dataError').textContent };
      const text = await backupBlob.text();
      const payload = JSON.parse(text);
      const exported = payload.app === "courseware-quiz" && payload.kind === "backup" && payload.version === 5 && payload.wordbook.length === 1 && payload.wordbook[0].word === "study" && !/api[_-]?key/i.test(text);
      localStorage.removeItem('courseware-quiz.wordbook.v1');
      const originalConfirm = window.confirm;
      window.confirm = () => true;
      try {
        const transfer = new DataTransfer();
        transfer.items.add(new File([text], "self-check.json", { type: "application/json" }));
        const input = document.getElementById("importBackup");
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        for (let i = 0; i < 160; i++) {
          if (document.getElementById("dataStatus").textContent.includes("已恢复")) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const restoredWords = JSON.parse(localStorage.getItem('courseware-quiz.wordbook.v1') || '[]');
        const restored = document.getElementById("dataStatus").textContent.includes("已恢复");
        const wordbookRestored = restoredWords.length === 1 && restoredWords[0].word === "study";
        const successfulDownloads = downloads;
        backupBlob = null;
        localStorage.setItem('courseware-quiz.wordbook.v1', '{broken-json');
        document.getElementById("exportJson").click();
        for (let i = 0; i < 160; i++) {
          if (document.getElementById("dataError").textContent.includes("已取消整库备份")) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const corruptBackupBlocked = !backupBlob && downloads === successfulDownloads && document.getElementById("dataError").textContent.includes("已取消整库备份");
        localStorage.removeItem('courseware-quiz.wordbook.v1');
        return { exported, singleDownload: successfulDownloads === 1, restored, wordbookRestored, corruptBackupBlocked };
      } finally {
        window.confirm = originalConfirm;
      }
    } finally {
      URL.createObjectURL = originalCreate;
      HTMLAnchorElement.prototype.click = originalClick;
    }
  })()`);
  check(backupCheck && backupCheck.exported, 'Backup export must contain valid courseware data and no API key fields');
  check(backupCheck && backupCheck.singleDownload, 'Rapid repeated backup clicks must create exactly one download');
  check(backupCheck && backupCheck.restored, 'Backup import must restore the exported learning data');
  check(backupCheck && backupCheck.wordbookRestored, 'Backup import must restore the exported wordbook');
  check(backupCheck && backupCheck.corruptBackupBlocked, 'Corrupt wordbook data must block backup export without a download');

  await setViewport(390, 844, false);
  await new Promise(resolve => setTimeout(resolve, 300));
  check(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Mobile course must not overflow horizontally');
  check(await evaluate('window.scrollX === 0'), 'Mobile course must retain its horizontal scroll origin');
  check(await evaluate('getComputedStyle(document.querySelector(".study-rail")).position === "fixed"'), 'Mobile navigation must use the bottom rail');
  check(await evaluate('Array.from(document.querySelectorAll("#studyNav .nav-text")).every(node => getComputedStyle(node).display === "none")'), 'Mobile module navigation must keep compact number-only buttons');
  check(await evaluate('!!document.getElementById("quickToolsSettings") && document.getElementById("quickToolsSettings").getBoundingClientRect().width > 0'), 'Mobile rail must retain access to quick tool settings');
  check(await evaluate('document.getElementById("learningDock").getBoundingClientRect().bottom <= innerHeight'), 'Mobile learning dock must remain inside the viewport');
  check(await evaluate('!document.getElementById("aiFab")'), 'Mobile view must not restore the floating AI button');
  check(await evaluate('getComputedStyle(document.getElementById("rightWorkspace")).backgroundColor !== "rgba(0, 0, 0, 0)"'), 'Mobile drawer must have a visible surface');
  await screenshot('03-mobile-course');
  await evaluate('document.getElementById("dockKnowledge").click()');
  await waitFor('!document.getElementById("knowledgeBase").hidden');
  check(await evaluate('(() => { const button = document.getElementById("dockBack"); const rect = button.getBoundingClientRect(); return !button.hidden && rect.width > 0 && rect.height >= 30 && rect.left >= 0 && rect.right <= innerWidth + 1; })()'), 'Mobile dock return button must be visible without horizontal overflow');
  await screenshot('06-mobile-knowledge-back');
  await evaluate('document.getElementById("dockBack").click()');
  await waitFor('document.getElementById("knowledgeBase").hidden && !document.getElementById("resultSection").hidden');
  await evaluate('document.getElementById("dockKnowledge").click()');
  await waitFor('!document.getElementById("knowledgeBase").hidden');
  await evaluate('if (!document.body.classList.contains("import-open")) document.getElementById("workspaceToggle").click()');
  await waitFor('document.body.classList.contains("import-open")');
  const mobileDrawer = await evaluate('(() => { const node = document.getElementById("rightWorkspace"); const rect = node.getBoundingClientRect(); const style = getComputedStyle(node); return {innerWidth, outerWidth, width: rect.width, left: rect.left, right: rect.right, cssWidth: style.width, cssRight: style.right, viewport: visualViewport && visualViewport.width}; })()');
  check(mobileDrawer.width >= mobileDrawer.innerWidth - 1 && mobileDrawer.left <= 1 && Math.abs(mobileDrawer.right - mobileDrawer.innerWidth) <= 1, 'Mobile drawer must fill the viewport edge to edge');
  await screenshot('04-mobile-drawer');

  await evaluate('document.getElementById("importClose").click()');
  await waitFor('!document.body.classList.contains("import-open")');
  await evaluate('document.getElementById("quickToolsSettings").click()');
  await waitFor('document.getElementById("quickToolsDialog").open');
  await evaluate('document.querySelector(\'#quickToolOptions input[value="lookup"]\').click()');
  await evaluate('document.getElementById("quickToolsX").click()');
  check(await evaluate('!document.getElementById("quickToolsDialog").open && JSON.parse(localStorage.getItem("courseware-quiz.quick-tools.v1") || "[]").join(",") === "wordbook,exam"'), 'Closing quick-tool settings must discard unsaved changes');
  await evaluate('document.getElementById("quickToolsSettings").click()');
  await waitFor('document.getElementById("quickToolsDialog").open');
  check(await evaluate('!document.querySelector(\'#quickToolOptions input[value="lookup"]\').checked'), 'Reopening quick-tool settings must restore saved selections');
  await evaluate('document.getElementById("quickToolsReset").click()');
  check(await evaluate('Array.from(document.querySelectorAll("#quickToolOptions input:checked")).map(input => input.value).join(",") === "lookup,wordbook,knowledge"'), 'Quick-tool reset must restore the default selection');
  await evaluate('document.querySelectorAll("#quickToolOptions input").forEach(input => { input.checked = false; })');
  await evaluate('document.getElementById("quickToolsSave").click()');
  check(await evaluate('document.querySelectorAll("[data-quick-tool]").length === 0 && JSON.parse(localStorage.getItem("courseware-quiz.quick-tools.v1") || "[]").length === 0'), 'An empty quick-tool selection must persist without restoring defaults');
  check(await evaluate('document.getElementById("quickToolsSettings").getBoundingClientRect().width > 0'), 'Quick-tool settings must remain reachable when the bar is empty');
  await evaluate('document.getElementById("quickToolsSettings").click()');
  await waitFor('document.getElementById("quickToolsDialog").open');
  await evaluate('document.getElementById("quickToolsReset").click()');
  await evaluate('document.getElementById("quickToolsSave").click()');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  const homeBackdropPoint = await evaluate(`(() => {
    const dialog = document.getElementById('homeDialog');
    const rect = dialog.getBoundingClientRect();
    const candidates = [
      { x: Math.max(1, rect.left / 2), y: rect.top + rect.height / 2 },
      { x: rect.left + rect.width / 2, y: Math.max(1, rect.top / 2) },
      { x: rect.left + rect.width / 2, y: Math.min(innerHeight - 1, rect.bottom + (innerHeight - rect.bottom) / 2) }
    ];
    return candidates.find(point => document.elementFromPoint(point.x, point.y) === dialog) || null;
  })()`);
  if (homeBackdropPoint) {
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: homeBackdropPoint.x, y: homeBackdropPoint.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: homeBackdropPoint.x, y: homeBackdropPoint.y, button: 'left', clickCount: 1 });
    await waitFor('!document.getElementById("homeDialog").open');
  } else {
    check(await evaluate('(() => { const rect = document.getElementById("homeDialog").getBoundingClientRect(); return rect.left <= 1 && rect.right >= innerWidth - 1; })()'), 'Home dialog must either expose a clickable backdrop or fill the viewport');
  }
  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  const homeShell = await evaluate('(() => { const rect = document.getElementById("homeDialog").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + Math.min(40, rect.height / 2) }; })()');
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: homeShell.x, y: homeShell.y, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: homeShell.x, y: homeShell.y, button: 'left', clickCount: 1 });
  check(await evaluate('document.getElementById("homeDialog").open'), 'Clicking inside a dialog must not close it');
  await evaluate('document.getElementById("homeClose").click()');

  await evaluate('document.querySelector(\'[data-quick-tool="wordbook"]\').focus()');
  await evaluate('document.querySelector(\'[data-quick-tool="wordbook"]\').click()');
  await waitFor('document.getElementById("wordbookDialog").open');
  await pressEscape();
  await waitFor('!document.getElementById("wordbookDialog").open');
  check(await evaluate('document.activeElement && document.activeElement.dataset.quickTool === "wordbook"'), 'Escape must close the wordbook and return focus to its trigger');

  await evaluate('document.querySelector(\'[data-quick-tool="lookup"]\').click()');
  await waitFor('!document.getElementById("workspacePanelLookup").hidden');
  await evaluate(`(() => {
    localStorage.removeItem('courseware-quiz.wordbook.v1');
    const input = document.getElementById('lookupInput');
    input.value = 'study';
    document.getElementById('lookupForm').requestSubmit();
  })()`);
  await waitFor('document.getElementById("lookupResult").dataset.word === "study" && document.querySelector(".lookup-save").textContent === "加入单词本"');
  await evaluate('(() => { const button = document.querySelector(".lookup-save"); button.click(); button.click(); })()');
  check(await evaluate('JSON.parse(localStorage.getItem("courseware-quiz.wordbook.v1") || "[]").length === 1 && document.querySelector(".lookup-save").classList.contains("is-saved")'), 'Rapid double-click must save a word exactly once');
  await evaluate('document.querySelector(\'[data-quick-tool="wordbook"]\').click()');
  await waitFor('document.getElementById("wordbookDialog").open');
  await evaluate('window.confirm = () => false; document.querySelector("[data-wordbook-remove]").click()');
  check(await evaluate('document.getElementById("wordbookList").children.length === 1 && JSON.parse(localStorage.getItem("courseware-quiz.wordbook.v1") || "[]").length === 1'), 'Cancelling wordbook deletion must keep the saved word');
  await evaluate('window.confirm = () => true; document.querySelector("[data-wordbook-remove]").click()');
  await waitFor('document.getElementById("wordbookList").children.length === 0');
  check(await evaluate('JSON.parse(localStorage.getItem("courseware-quiz.wordbook.v1") || "[]").length === 0'), 'Confirmed wordbook deletion must remove local data');
  await evaluate('document.getElementById("wordbookClose").click()');
  check(await evaluate('document.querySelector(".lookup-save").textContent === "加入单词本"'), 'Deleting from the wordbook must immediately reset the lookup save button');

  await new Promise(resolve => setTimeout(resolve, 400));
  await evaluate(`(() => {
    window.__interactionOriginalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'courseware-quiz.wordbook.v1') throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return window.__interactionOriginalSetItem.call(this, key, value);
    };
  })()`);
  await evaluate('document.querySelector(".lookup-save").click()');
  await waitFor('document.getElementById("lookupStatus").textContent.includes("浏览器未能保存")');
  check(await evaluate('JSON.parse(localStorage.getItem("courseware-quiz.wordbook.v1") || "[]").length === 0 && !document.querySelector(".lookup-save").classList.contains("is-saved")'), 'A failed local write must not claim the word was saved');
  await evaluate('Storage.prototype.setItem = window.__interactionOriginalSetItem; delete window.__interactionOriginalSetItem');

  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
  const tabletResults = [];
  for (const viewport of [{ width: 768, height: 1024, name: 'portrait' }, { width: 1024, height: 768, name: 'landscape' }]) {
    await setViewport(viewport.width, viewport.height, true);
    await evaluate('if (document.body.classList.contains("import-open")) document.getElementById("importClose").click(); scrollTo(0, 0)');
    await new Promise(resolve => setTimeout(resolve, 250));
    await touchSwipe(viewport.width / 2, viewport.height * 0.72, viewport.height * 0.28);
    const pageScroll = await evaluate('scrollY');
    check(pageScroll > 50, viewport.name + ' tablet must scroll the main page by touch');

    await evaluate('scrollTo(0, 0); document.getElementById("workspaceToggle").click()');
    await waitFor('document.body.classList.contains("import-open")');
    const centerWidthBefore = await evaluate('document.querySelector(".center-col").getBoundingClientRect().width');
    await evaluate('document.getElementById("workspaceTabImport").click()');
    await waitFor('!document.getElementById("workspacePanelImport").hidden');
    await new Promise(resolve => setTimeout(resolve, 150));
    const drawerPoint = await evaluate(`(() => {
      const drawer = document.getElementById('rightWorkspace');
      const panel = document.querySelector('.workspace-panel:not([hidden])');
      const rect = drawer.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      panel.scrollTop = 0;
      const centerRect = document.querySelector('.center-col').getBoundingClientRect();
      const x = rect.right - 20;
      const visibleBottom = Math.min(panelRect.bottom, innerHeight);
      const y = Math.max(panelRect.top + 40, visibleBottom - Math.min(160, (visibleBottom - panelRect.top) * 0.3));
      const hit = document.elementFromPoint(x, y);
      const scrimStyle = getComputedStyle(document.getElementById('importScrim'));
      return {
        x,
        y,
        width: rect.width,
        left: rect.left,
        centerWidth: centerRect.width,
        gap: rect.left - centerRect.right,
        hitDrawer: !!hit && !!hit.closest('#rightWorkspace'),
        drawerZ: Number(getComputedStyle(drawer).zIndex),
        scrimZ: scrimStyle.zIndex,
        scrimPointerEvents: scrimStyle.pointerEvents,
        scrimBackdrop: scrimStyle.backdropFilter,
        bodyOverflow: getComputedStyle(document.body).overflow,
        role: drawer.getAttribute('role'),
        ariaModal: drawer.getAttribute('aria-modal'),
        hasResizeHandle: !!document.getElementById('workspaceResizeHandle') || !!document.querySelector('.workspace-resize-handle'),
        innerWidth,
        outerWidth,
        visualWidth: visualViewport && visualViewport.width,
        visualScale: visualViewport && visualViewport.scale
      };
    })()`);
    check(drawerPoint.hitDrawer && drawerPoint.drawerZ > drawerPoint.scrimZ, viewport.name + ' tablet drawer must stay above its scrim');
    check(Math.abs(drawerPoint.centerWidth - centerWidthBefore) < 1, viewport.name + ' tablet workspace must not shrink the central column');
    check(drawerPoint.scrimBackdrop === 'none', viewport.name + ' tablet workspace must not blur the content behind it');
    if (viewport.name === 'landscape') {
      check(drawerPoint.width === 420 && drawerPoint.scrimPointerEvents === 'none' && drawerPoint.bodyOverflow === 'visible' && !drawerPoint.role && !drawerPoint.ariaModal && !drawerPoint.hasResizeHandle, 'Tablet landscape must use a closable non-modal 420px floating workspace without locking or resizing the page');
    } else {
      check(drawerPoint.role === 'dialog' && drawerPoint.ariaModal === 'true' && !drawerPoint.hasResizeHandle, 'Tablet portrait must keep its full-width modal drawer without an unusable resize handle');
    }
    let drawerScroll = 0;
    for (let attempt = 0; attempt < 3 && drawerScroll <= 50; attempt++) {
      const fromY = await evaluate(`(() => {
        const panel = document.querySelector('.workspace-panel:not([hidden])');
        const top = panel.getBoundingClientRect().top;
        const bottom = Math.min(panel.getBoundingClientRect().bottom, innerHeight);
        return Math.max(top + 60, bottom - 120);
      })()`);
      await touchSwipe(drawerPoint.x, fromY, fromY - 260);
      drawerScroll = await evaluate('document.querySelector(".workspace-panel:not([hidden])").scrollTop');
    }
    check(drawerScroll > 50, viewport.name + ' tablet workspace content must scroll by touch');
    await screenshot('tablet-' + viewport.name + '-drawer');
    tabletResults.push({ orientation: viewport.name, pageScroll, drawerScroll, hitDrawer: drawerPoint.hitDrawer, drawerZ: drawerPoint.drawerZ, scrimZ: drawerPoint.scrimZ, scrimPointerEvents: drawerPoint.scrimPointerEvents, gap: drawerPoint.gap, width: await evaluate('document.getElementById("rightWorkspace").getBoundingClientRect().width'), role: drawerPoint.role, hasResizeHandle: drawerPoint.hasResizeHandle, innerWidth: drawerPoint.innerWidth, outerWidth: drawerPoint.outerWidth, visualWidth: drawerPoint.visualWidth, visualScale: drawerPoint.visualScale });
    await evaluate('document.getElementById("importClose").click()');
    await waitFor('!document.body.classList.contains("import-open")');
  }
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });

  check(exceptions.length === 0, 'Runtime exceptions: ' + exceptions.join(' | '));
  const relevantConsoleErrors = consoleErrors.filter(message => !/favicon|ERR_FILE_NOT_FOUND/.test(message));
  check(relevantConsoleErrors.length === 0, 'Console errors: ' + relevantConsoleErrors.join(' | '));
  console.log(JSON.stringify({ url: baseUrl, failures, exceptions, consoleErrors: relevantConsoleErrors, mobileDrawer, desktopWorkspace, selectedTextLength: selectedText.length, clipboardWorkspace, tabletResults, backupCheck, screenshots: outputDir }, null, 2));
  ws.close();
  if (targetId) await fetch('http://127.0.0.1:9222/json/close/' + targetId);
  process.exitCode = failures.length ? 1 : 0;
})().catch(error => {
  console.error(error.stack || error);
  if (ws) ws.close();
  if (targetId) fetch('http://127.0.0.1:9222/json/close/' + targetId).catch(() => {});
  process.exitCode = 1;
});
