const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const failures = [];
const exceptions = [];
const consoleErrors = [];
const pending = new Map();
let seq = 0;
let ws;
let targetId;
let server;

function check(condition, message) {
  if (!condition) failures.push(message);
}

function startServer() {
  const types = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.json': 'application/json;charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(root, relative);
    if (!filePath.startsWith(root + path.sep) && filePath !== path.join(root, 'index.html')) return res.writeHead(403).end();
    fs.readFile(filePath, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': types[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
}

async function cdp(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 20000);
    ws.send(JSON.stringify({ id, method, params }), error => {
      if (error) { clearTimeout(timer); reject(error); }
    });
    pending.set(id, { resolve, reject, timer });
  });
}

async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error((result.exceptionDetails.exception || {}).description || result.exceptionDetails.text);
  return result.result.value;
}

async function waitFor(expression, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw new Error('Timed out waiting for: ' + expression);
}

async function openTarget(baseUrl) {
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
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') consoleErrors.push(message.params.args.map(arg => arg.value || arg.description).join(' '));
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_navWorkspace=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("generate")');
}

async function run() {
  await startServer();
  const baseUrl = process.env.QA_BASE_URL ? process.env.QA_BASE_URL.replace(/\/$/, '') : 'http://127.0.0.1:' + server.address().port;
  await openTarget(baseUrl);
  await cdp('Storage.clearDataForOrigin', { origin: baseUrl, storageTypes: 'indexeddb,local_storage,cache_storage' });
  await evaluate('localStorage.clear()');
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_navReset=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.querySelector(".demo-load")');
  await evaluate('document.querySelector(".demo-load").click()');
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');

  check(await evaluate(`(() => {
    const close = document.getElementById('importClose');
    const style = getComputedStyle(close);
    const rect = close.getBoundingClientRect();
    return style.display !== 'none' && rect.width > 0 && rect.height > 0;
  })()`), '桌面右侧栏关闭按钮必须可见');

  await evaluate('document.getElementById("importClose").click()');
  check(await evaluate('document.body.classList.contains("workspace-collapsed") && getComputedStyle(document.getElementById("rightWorkspace")).display === "none"'), '桌面右侧栏必须能够真正关闭');
  await evaluate('document.getElementById("workspaceToggle").click()');
  check(await evaluate('!document.body.classList.contains("workspace-collapsed") && getComputedStyle(document.getElementById("rightWorkspace")).display === "flex"'), '桌面右侧栏关闭后必须能够重新打开');

  check(await evaluate(`(() => {
    const workspace = document.getElementById('rightWorkspace');
    const tabs = Array.from(document.querySelectorAll('[data-workspace-tab]')).filter(tab => ['import', 'history', 'qa', 'lookup'].includes(tab.dataset.workspaceTab));
    const cards = tabs.map(tab => {
      tab.click();
      const card = document.querySelector('[data-workspace-panel]:not([hidden]) .card');
      const rect = card.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    tabs[0].click();
    const first = cards[0];
    return !document.getElementById('workspaceResizeHandle') &&
      !document.querySelector('.workspace-resize-handle') &&
      workspace.getBoundingClientRect().width === 420 &&
      cards.every(card => card.width > 0 && Math.abs(card.left - first.left) < 1 && Math.abs(card.right - first.right) < 1 && Math.abs(card.width - first.width) < 24);
  })()`), '右侧栏必须移除调宽绿线，并让所有工具卡保持相同宽度和左右位置');
  check(await evaluate('document.documentElement.style.getPropertyValue("--workspace-width") === ""'), '右侧栏不得再写入自定义宽度');

  check(await evaluate(`Array.from(document.querySelectorAll('[data-workspace-tab]')).map(button => button.dataset.workspaceTab).join(',') === 'import,history,chat,qa-history,qa,lookup'`), '右侧栏必须包含问 AI、AI 记录和最近问答等六个正式页签');

  check(await evaluate(`(() => {
    const panel = document.querySelector('.workspace-panel:not([hidden])');
    const workspace = document.getElementById('rightWorkspace');
    panel.scrollTop = 240;
    const separated = workspace.scrollTop === 0 && panel.scrollTop > 0;
    panel.scrollTop = 0;
    return separated;
  })()`), '右侧栏内容面板必须独立滚动，不带动头部和标签');

  const questionQid = await evaluate(`document.querySelector('.module-pane:not([hidden]) .question[data-qid]').dataset.qid`);
  await evaluate(`document.querySelector('.module-pane:not([hidden]) .question[data-qid] .q-point-link').click()`);
  await waitFor(`document.querySelector('.module-pane:not([hidden]) .module-tab[data-tab="knowledge"].is-active') && document.querySelector('.module-pane:not([hidden]) .point.is-target')`);
  check(await evaluate('document.querySelector("#historyMenu .is-current").textContent.includes("知识点")'), '题目跳转知识点必须记录全局导航步骤');
  await evaluate('document.getElementById("historyBack").click()');
  await waitFor(`document.querySelector('.module-pane:not([hidden]) .module-tab[data-tab="quiz"].is-active') && document.querySelector('.question[data-qid="${questionQid}"]') === document.activeElement`);
  check(await evaluate(`document.querySelector("#historyMenu .is-current").textContent.includes(${JSON.stringify(questionQid)})`), '返回上一步必须恢复原题而不是模块顶部');

  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && !document.getElementById("learningPath").hidden');
  await evaluate('document.getElementById("historyBack").click()');
  await waitFor(`document.getElementById("knowledgeMap").hidden && document.querySelector('.question[data-qid="${questionQid}"]') === document.activeElement`);

  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && !document.getElementById("learningPath").hidden');
  await evaluate('document.getElementById("historyMenuToggle").click()');
  check(await evaluate('!document.getElementById("historyMenu").hidden && document.querySelectorAll("#historyMenu .history-menu-item").length >= 3'), '轨迹菜单必须列出主页面浏览步骤');
  await evaluate(`Array.from(document.querySelectorAll('#historyMenu .history-menu-item')).find(item => item.textContent.includes(${JSON.stringify(questionQid)})).click()`);
  await waitFor(`document.getElementById("knowledgeMap").hidden && document.querySelector('.question[data-qid="${questionQid}"]') === document.activeElement`);

  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && !document.getElementById("learningPath").hidden');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }))`);
  await waitFor(`document.getElementById("knowledgeMap").hidden && document.querySelector('.question[data-qid="${questionQid}"]') === document.activeElement`);
  check(true, 'Alt + 左方向键必须执行全局返回');

  await evaluate(`document.querySelector('[data-home-action="ai"]').click()`);
  await waitFor('document.getElementById("selectionAskDialog").open && document.body.classList.contains("import-open") && !document.body.classList.contains("workspace-collapsed")');
  check(await evaluate(`(() => {
    const dialog = document.getElementById('selectionAskDialog');
    const workspace = document.getElementById('rightWorkspace');
    const rect = dialog.getBoundingClientRect();
    const center = document.querySelector('.center-col').getBoundingClientRect();
    return workspace.contains(dialog) && document.querySelector('[data-workspace-tab="chat"]').getAttribute('aria-selected') === 'true' &&
      Math.abs(rect.width - workspace.clientWidth) < 1 && rect.left >= center.right && getComputedStyle(dialog).position === 'static';
  })()`), '问 AI 必须嵌入右侧栏，与中间学习区并排且不遮挡');
  await evaluate('document.getElementById("workspaceTabImport").click()');
  await waitFor('!document.getElementById("selectionAskDialog").open && document.querySelector(\'[data-workspace-tab="import"]\').getAttribute("aria-selected") === "true"');
  check(true, '切换到其他右侧工具时必须收起 AI 对话但保留对话上下文');

  await evaluate(`document.querySelector('[data-home-action="history"]').click()`);
  await waitFor('!document.getElementById("qaHistoryDialog").hidden && document.body.classList.contains("import-open") && !document.body.classList.contains("workspace-collapsed")');
  check(await evaluate(`(() => {
    const panel = document.getElementById('qaHistoryDialog');
    const workspace = document.getElementById('rightWorkspace');
    const rect = panel.getBoundingClientRect();
    const center = document.querySelector('.center-col').getBoundingClientRect();
    return workspace.contains(panel) && document.querySelector('[data-workspace-tab="qa-history"]').getAttribute('aria-selected') === 'true' &&
      Math.abs(rect.width - workspace.clientWidth) < 1 && rect.left >= center.right && getComputedStyle(panel).position === 'static';
  })()`), 'AI 记录必须嵌入右侧栏，与中间学习区并排且不遮挡');
  await evaluate('document.getElementById("qaHistoryX").click()');
  await waitFor('document.getElementById("qaHistoryDialog").hidden && document.querySelector(\'[data-workspace-tab="qa"]\').getAttribute("aria-selected") === "true"');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open && document.body.classList.contains("workspace-collapsed")');
  check(true, '打开功能主页时必须自动收起右侧工作台');
  await evaluate('document.getElementById("homeClose").click()');
  await evaluate('document.getElementById("workspaceToggle").click()');
  await waitFor('!document.body.classList.contains("workspace-collapsed")');
  await evaluate('document.querySelector(\'[data-quick-tool="wordbook"]\').click()');
  await waitFor('document.getElementById("wordbookDialog").open && document.body.classList.contains("workspace-collapsed")');
  check(true, '打开单词本时必须自动收起右侧工作台');
  await evaluate('document.getElementById("wordbookClose").click()');
  await evaluate('document.getElementById("workspaceToggle").click()');
  await waitFor('!document.body.classList.contains("workspace-collapsed")');

  check(await evaluate(`!/截图仅|仅用于前端|不会发送给模型|仅用于回看|不会重新发送|默认发送截图|需要视觉模型|发送截图|截图不会|截图只|仅本地|截图模式/.test(document.body.innerText)`), '界面不得再出现截图隐私说明覆盖文案');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.dispatchEvent(new Event("resize"))');
  await evaluate('document.getElementById("importClose").click()');
  const tabletCenterWidth = await evaluate('document.querySelector(".center-col").getBoundingClientRect().width');
  await evaluate('document.getElementById("workspaceToggle").click()');
  await waitFor('document.body.classList.contains("import-open")');
  check(await evaluate(`(() => {
    const drawer = document.getElementById('rightWorkspace');
    const rect = drawer.getBoundingClientRect();
    return rect.width === 420 && document.getElementById('importScrim').hidden &&
      getComputedStyle(document.body).overflow === 'visible' && !drawer.getAttribute('role') &&
      !drawer.getAttribute('aria-modal') && Math.abs(document.querySelector('.center-col').getBoundingClientRect().width - ${tabletCenterWidth}) < 1;
  })()`), '861–1040px workspace must float without shrinking or locking the center');
  await evaluate('document.getElementById("workspaceTabChat").click()');
  await waitFor('document.getElementById("selectionAskDialog").open && document.querySelector(\'[data-workspace-tab="chat"]\').getAttribute("aria-selected") === "true"');
  check(await evaluate(`(() => {
    const dialog = document.getElementById('selectionAskDialog');
    const rect = dialog.getBoundingClientRect();
    return Math.abs(rect.width - document.getElementById('rightWorkspace').clientWidth) < 1 && getComputedStyle(dialog).position === 'static' &&
      getComputedStyle(document.body).overflow === 'visible' && document.getElementById('importScrim').hidden &&
      Math.abs(document.querySelector('.center-col').getBoundingClientRect().width - ${tabletCenterWidth}) < 1;
  })()`), '平板问 AI 必须保持 420px 非模态浮层，不压缩中央学习区');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.dispatchEvent(new Event("resize"))');
  check(await evaluate('document.body.classList.contains("import-open") && document.getElementById("selectionAskDialog").getBoundingClientRect().left >= document.querySelector(".center-col").getBoundingClientRect().right'), 'An open AI workspace must stay open and become side-by-side on desktop');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate('window.dispatchEvent(new Event("resize"))');
  await waitFor('document.body.classList.contains("import-open") && document.getElementById("rightWorkspace").getAttribute("aria-modal") === "true"');
  check(await evaluate('document.getElementById("selectionAskDialog").getBoundingClientRect().width === document.getElementById("rightWorkspace").clientWidth && document.documentElement.scrollWidth <= window.innerWidth + 1'), 'Desktop switching to mobile must keep AI chat in a full-width drawer without horizontal overflow');
  await evaluate('document.getElementById("importClose").click()');
  await waitFor('!document.body.classList.contains("import-open") && document.getElementById("importScrim").hidden');

  if (failures.length || exceptions.length || consoleErrors.length) process.exitCode = 1;
}

run().catch(error => {
  failures.push(error.stack || error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (ws) ws.close();
  if (targetId) {
    try { await fetch('http://127.0.0.1:9222/json/close/' + targetId); } catch (error) { /* Test target cleanup is best-effort. */ }
  }
  if (server) await new Promise(resolve => server.close(resolve));
  console.log(JSON.stringify({ failures, exceptions, consoleErrors }, null, 2));
});
