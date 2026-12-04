const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(__dirname, 'qa-image-shots');
const failures = [];
const exceptions = [];
const consoleErrors = [];
const requests = [];
const mathAnswer = [
  '这是第一轮回答：先看函数值。',
  '',
  '\\[',
  'f(x)=\\begin{cases}',
  '0,& x<0,\\\\',
  '1,& x\\ge 0.',
  '\\end{cases}',
  '\\]',
  '',
  '在 \\(x=0\\) 处，左极限为 $0$，右极限为 $$1$$，且 \\(\\lim_{x\\to 0}f(x)\\) 不存在。',
  '<img src=x onerror="window.__mathXss=1">',
  '',
  '```text',
  '\\(x=0\\)',
  '```'
].join('\n');
const pending = new Map();
let seq = 0;
let ws;
let targetId;
let staticServer;
let mockServer;
let baseUrl;
let mockUrl;

function check(condition, message) {
  if (!condition) failures.push(message);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json;charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function startStaticServer() {
  const types = {
    '.html': 'text/html;charset=utf-8',
    '.js': 'text/javascript;charset=utf-8',
    '.css': 'text/css;charset=utf-8',
    '.json': 'application/json;charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2'
  };
  staticServer = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, baseUrl || 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(root, relative);
    if (!filePath.startsWith(root + path.sep) && filePath !== path.join(root, 'index.html')) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(filePath, (error, data) => {
      if (error) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': types[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(data);
    });
  });
  return new Promise(resolve => staticServer.listen(0, '127.0.0.1', resolve));
}

function startMockServer() {
  mockServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(new URL(req.url, mockUrl || 'http://127.0.0.1').pathname)) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch (error) {
        sendJson(res, 400, { error: 'invalid json' });
        return;
      }
      requests.push(body);
      const content = requests.length === 1
        ? mathAnswer
        : '这是追问回答：左右导数相等时光滑，否则出现尖角。';
      res.writeHead(200, {
        'Content-Type': 'text/event-stream;charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
}

async function cdp(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 20000);
    ws.send(JSON.stringify({ id, method, params }), error => {
      if (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
    pending.set(id, { resolve, reject, timer });
  });
}

async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error((result.exceptionDetails.exception || {}).description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function waitFor(expression, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for: ' + expression + '; threads=' + await evaluate('document.querySelectorAll("#qaHistoryBody .qa-thread").length') + '; assistants=' + await evaluate('document.querySelectorAll("#selectionAskChat .chat-msg.is-assistant .chat-text").length'));
}

async function screenshot(name) {
  const result = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputDir, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function resetFresh() {
  await cdp('Network.enable');
  await cdp('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_qa=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("generate") && !!document.getElementById("apiProvider")');
  await cdp('Storage.clearDataForOrigin', { origin: new URL(baseUrl).origin, storageTypes: 'indexeddb,local_storage,cache_storage' });
  await evaluate('localStorage.clear()');
  const resetUrl = new URL(baseUrl + '/index.html');
  resetUrl.searchParams.set('_reset', Date.now() + '-' + Math.random().toString(36).slice(2));
  await cdp('Page.navigate', { url: resetUrl.toString() });
  await waitFor('location.search.includes("_reset=") && document.readyState === "complete" && !!document.getElementById("generate") && !!document.getElementById("apiProvider")');
}

async function openTarget() {
  const created = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then(response => response.json());
  targetId = created.id;
  ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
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
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(message.params.args.map(arg => arg.value || arg.description).join(' '));
    }
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');
}

async function dragRegion() {
  const box = await evaluate(`(() => {
    const point = document.querySelector('#knowledgeMap:not([hidden]) .path-point') || document.querySelector('.module-pane:not([hidden]) .point');
    const rect = point.getBoundingClientRect();
    return {
      left: Math.max(290, Math.round(rect.left + 8)),
      top: Math.max(100, Math.round(rect.top + 8)),
      right: Math.min(innerWidth - 340, Math.round(rect.left + Math.min(520, rect.width - 16))),
      bottom: Math.min(innerHeight - 40, Math.round(rect.top + 210))
    };
  })()`);
  if (box.right - box.left < 80 || box.bottom - box.top < 80) throw new Error('No visible course area for region test');
  for (const [type, x, y] of [
    ['mousePressed', box.left, box.top],
    ['mouseMoved', box.right, box.bottom],
    ['mouseReleased', box.right, box.bottom]
  ]) {
    await cdp('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: type === 'mouseReleased' ? 1 : 0
    });
  }
}

async function run() {
  fs.mkdirSync(outputDir, { recursive: true });
  if (process.env.QA_BASE_URL) {
    baseUrl = process.env.QA_BASE_URL.replace(/\/$/, '');
  } else {
    await startStaticServer();
    baseUrl = 'http://127.0.0.1:' + staticServer.address().port;
  }
  await startMockServer();
  mockUrl = 'http://127.0.0.1:' + mockServer.address().port + '/v1';
  await openTarget();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await resetFresh();

  check(await evaluate(`[
    'vocabNav', 'vocabView', 'dictPopover', 'aiFab', 'workspaceTabVocab', 'navReplacement'
  ].every(id => !document.getElementById(id))`), 'Removed dictionary and floating-AI controls must stay absent');
  check(await evaluate(`Array.from(document.querySelectorAll('[data-workspace-tab]')).map(button => button.dataset.workspaceTab).join(',') === 'import,history,chat,qa-history,qa,lookup'`), 'Right drawer must contain import, course history, AI chat, full AI history, recent QA and lookup tabs');
  check(await evaluate(`document.getElementById('rightWorkspace').contains(document.getElementById('selectionAskDialog')) && document.getElementById('rightWorkspace').contains(document.getElementById('qaHistoryDialog'))`), 'AI chat and full AI history must live inside the right workspace');

  await evaluate(`(() => {
    const provider = document.getElementById('apiProvider');
    provider.value = 'custom';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('apiBaseUrl').value = ${JSON.stringify(mockUrl)};
    document.getElementById('modelName').value = 'qa-image-model';
    document.getElementById('apiKey').value = 'qa-image-secret';
    document.getElementById('rememberKey').checked = false;
    document.getElementById('rememberKey').dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('.demo-load').click();
  })()`);
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');
  if (process.env.QA_BASE_URL) {
    await evaluate(`(() => {
      window.__qaRequests = [];
      const originalFetch = window.fetch;
      window.fetch = async function (input, init) {
        const url = typeof input === 'string' ? input : input.url;
        if (url.includes('/chat/completions')) {
          window.__qaRequests.push(JSON.parse(init.body));
          const content = window.__qaRequests.length === 1
            ? ${JSON.stringify(mathAnswer)}
            : '这是追问回答：左右导数相等时光滑，否则出现尖角。';
          const stream = 'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] }) + '\\n\\n'
            + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\\n\\n'
            + 'data: [DONE]\\n\\n';
          return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream;charset=utf-8' } });
        }
        return originalFetch.apply(this, arguments);
      };
    })()`);
  }
  await evaluate('document.querySelector(".module-pane:not([hidden]) .module-tab[data-tab=knowledge]").click()');
  await waitFor('document.querySelector(".module-pane:not([hidden]) .point")');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="region"]\').click()');
  await waitFor('!document.getElementById("selectionRegionLayer").hidden');
  await dragRegion();
  await waitFor('document.getElementById("selectionAskDialog").open');
  check(await evaluate(`document.getElementById('rightWorkspace').contains(document.getElementById('selectionAskDialog')) && document.body.classList.contains('import-open') && !document.body.classList.contains('workspace-collapsed') && document.querySelector('[data-workspace-tab="chat"]').getAttribute('aria-selected') === 'true'`), 'Region AI chat must open as an embedded right-workspace tab');
  await waitFor('!document.getElementById("selectionAskImageWrap").hidden && document.getElementById("selectionAskImage").src.startsWith("data:image/png;base64,")');
  check(await evaluate('!document.getElementById("selectionAskSendMode")'), 'The send-mode toggle must not be rendered');
  check(await evaluate('document.getElementById("selectionAskReference").hidden && document.getElementById("selectionAskReferenceFoot").hidden'), 'Real region capture must keep extracted text hidden behind the screenshot');
  check(await evaluate('document.getElementById("selectionAskReferenceLabel").hidden'), 'The extracted-text label must not be shown with a screenshot');
  await screenshot('00-real-region-capture');
  await evaluate('document.getElementById("selectionAskX").click()');
  await waitFor('!document.getElementById("selectionAskDialog").open');

  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && document.querySelector("#knowledgeMap .path-point")');
  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="region"]\').click()');
  await waitFor('!document.getElementById("selectionRegionLayer").hidden');
  await dragRegion();
  await waitFor('document.getElementById("selectionAskDialog").open');
  await waitFor('!document.getElementById("selectionAskImageWrap").hidden && document.getElementById("selectionAskImage").src.startsWith("data:image/png;base64,")');
  check(await evaluate('!document.getElementById("knowledgeMap").hidden && document.getElementById("selectionAskReference").hidden'), 'Learning-path region capture must show a real screenshot without an extracted-text editor');
  await screenshot('00b-real-path-region-capture');
  await evaluate('document.getElementById("selectionAskX").click()');
  await waitFor('!document.getElementById("selectionAskDialog").open');

  await evaluate(`(() => {
    window.html2canvas = async () => { throw new Error('capture-failed'); };
    document.getElementById('homeButton').click();
  })()`);
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="region"]\').click()');
  await waitFor('!document.getElementById("selectionRegionLayer").hidden');
  await dragRegion();
  await waitFor('!document.getElementById("error").hidden && document.getElementById("errorText").textContent.includes("圈选截图生成失败")');
  check(await evaluate('!document.getElementById("selectionAskDialog").open && !document.getElementById("selectionAskImageWrap").getClientRects().length'), 'Failed region capture must not open a text-only composer or pretend an image exists');

  await evaluate(`(() => {
    window.html2canvas = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff8df';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#285943';
      context.fillRect(24, 24, 592, 92);
      context.fillStyle = '#ffffff';
      context.font = 'bold 34px sans-serif';
      context.fillText('LIMIT AND DERIVATIVE', 48, 83);
      context.fillStyle = '#222222';
      context.font = '28px sans-serif';
      context.fillText('连续但不可导：比较左右极限', 42, 174);
      context.fillText('左右导数：2 与 a', 42, 222);
      context.fillText('history image first', 42, 286);
      return canvas;
    };
    document.getElementById('homeButton').click();
  })()`);
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="region"]\').click()');
  await waitFor('!document.getElementById("selectionRegionLayer").hidden');
  await dragRegion();
  await waitFor('document.getElementById("selectionAskDialog").open');
  await waitFor('document.getElementById("selectionAskImage").src.startsWith("data:image/png;base64,")');
  check(await evaluate('document.getElementById("selectionAskReference").value.length > 2'), 'Region selection must extract visible text by DOM position');
  check(await evaluate('document.getElementById("selectionAskReference").hidden && document.getElementById("selectionAskReferenceFoot").hidden'), 'Extracted text must remain hidden when a screenshot is attached');
  check(await evaluate('document.getElementById("selectionAskImageWrap").hidden === false'), 'The attached screenshot must be visible in the composer');

  await evaluate(`(() => {
    document.getElementById('selectionAskInput').value = '为什么连续但不可导？';
    document.getElementById('selectionAskSend').click();
  })()`);
  await waitFor('document.querySelectorAll("#selectionAskChat .chat-msg.is-assistant .chat-text").length === 1');
  if (process.env.QA_BASE_URL) requests.push(...await evaluate('window.__qaRequests.splice(0)'));
  await waitFor('document.getElementById("qaCardList").querySelectorAll(".qa-recent-image").length === 1');
  await waitFor('!document.getElementById("selectionAskInput").disabled && document.getElementById("selectionAskStatus").textContent.includes("已保存到对话历史")');
  const messageOrder = await evaluate(`(() => {
    const bubble = document.querySelector('#selectionAskChat .chat-msg.is-user .chat-bubble');
    return Array.from(bubble.children).map(node => node.className);
  })()`);
  check(messageOrder[0] === 'chat-msg-image' && messageOrder.includes('chat-text'), 'Text-mode user message must show its screenshot before the question');
  check(await evaluate('document.querySelector("#selectionAskChat .chat-msg.is-user .chat-text").textContent.trim() === "为什么连续但不可导？"'), 'The user message must show only the typed question, not the extracted excerpt');
  check(requests.length === 1 && !JSON.stringify(requests[0].messages).includes('image_url'), 'Text-mode request must not upload the screenshot');
  check(requests[0].messages[0].content.includes('课件背景') && requests[0].messages[0].content.includes('高等数学'), 'First system prompt must describe the current courseware');
  check(requests[0].messages.every(message => typeof message.content === 'string') && !JSON.stringify(requests[0]).includes('data:image/'), 'Every request message must be plain text without image data');
  check(JSON.stringify(requests[0].messages).includes('为什么连续但不可导'), 'Text-mode request must include the question');
  const liveMath = await evaluate(`(() => {
    const text = document.querySelector('#selectionAskChat .chat-msg.is-assistant .chat-text');
    return {
      katex: text.querySelectorAll('.katex').length,
      display: text.querySelectorAll('.katex-display').length,
      injected: text.querySelectorAll('img,script').length,
      codeKatex: text.querySelectorAll('pre .katex, code .katex').length,
      codeText: text.querySelector('pre code')?.textContent.trim() || '',
      xss: window.__mathXss === true
    };
  })()`);
  check(liveMath.katex >= 5 && liveMath.display >= 2, 'Live AI answer must render backslash-delimited and dollar-delimited formulas');
  check(!liveMath.xss && liveMath.injected === 0, 'Formula rendering must keep model HTML escaped');
  check(liveMath.codeKatex === 0 && liveMath.codeText === '\\(x=0\\)', 'Formula syntax inside code blocks must stay literal');

  const stored = await evaluate(`(async () => {
    for (let i = 0; i < 100; i++) {
      const rows = await new Promise((resolve, reject) => {
        const request = indexedDB.open('courseware-quiz');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
          all.onsuccess = () => { resolve(all.result || []); db.close(); };
          all.onerror = () => reject(all.error);
        };
      });
      if (rows.length) return rows[0];
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return null;
  })()`);
  check(stored && stored.imageDataUrl && stored.imageDataUrl.startsWith('data:image/png;base64,'), 'QA history must persist the screenshot');
  check(stored && stored.excerpt && stored.excerpt.length > 2, 'QA history must retain extracted text for restored follow-up context');
  check(stored && stored.imageDataUrl.length <= 600000, 'Stored history screenshot must obey the size limit');
  check(!JSON.stringify(stored).includes('qa-image-secret'), 'QA history must not persist the API key');
  await screenshot('01-desktop-message-image-first');

  await evaluate(`(() => {
    document.getElementById('selectionAskInput').value = '同一窗口再追问一轮';
    document.getElementById('selectionAskSend').click();
  })()`);
  await waitFor('!document.getElementById("selectionAskInput").disabled && document.getElementById("selectionAskStatus").textContent.includes("已保存到对话历史")');
  await waitFor('document.getElementById("selectionAskStatus").textContent.includes("已保存到对话历史")');
  if (process.env.QA_BASE_URL) requests.push(...await evaluate('window.__qaRequests.splice(0)'));
  const sameWindowRows = await evaluate(`(async () => {
    const rows = await new Promise((resolve, reject) => {
      const request = indexedDB.open('courseware-quiz');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
        all.onsuccess = () => { resolve(all.result || []); db.close(); };
        all.onerror = () => reject(all.error);
      };
    });
    return rows.sort((a, b) => a.round - b.round).map(row => ({ id: row.id, threadId: row.threadId, round: row.round }));
  })()`);
  check(sameWindowRows.length === 2, 'Two messages in one open chat window must persist exactly two rounds');
  check(sameWindowRows[0].threadId && sameWindowRows[0].threadId === sameWindowRows[1].threadId, 'Two messages in one open chat window must share one thread ID');
  await waitFor('document.getElementById("qaCardCount").textContent.includes("2 轮")');
  check(await evaluate('document.querySelectorAll("#qaCardList .qa-recent-item").length === 1'), 'Recent AI history must show one card for a two-round conversation');
  check(await evaluate('document.getElementById("qaCardCount").textContent.includes("1 段对话") && document.getElementById("qaCardCount").textContent.includes("2 轮")'), 'Recent AI history count must report conversations and rounds separately');

  await evaluate('document.getElementById("selectionAskX").click()');
  await waitFor('!document.getElementById("selectionAskDialog").open');
  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await waitFor('document.getElementById("homeMetaHistory").textContent.includes("2 轮")');
  check(await evaluate('document.querySelectorAll("#homeRecentList .home-recent-item").length === 1'), 'Home recent history must show one card for a two-round conversation');
  check(await evaluate('document.getElementById("homeMetaHistory").textContent.includes("1 段对话") && document.getElementById("homeMetaHistory").textContent.includes("2 轮")'), 'Home recent history count must report conversations and rounds separately');
  await evaluate('document.querySelector(\'[data-home-action="history"]\').click()');
  await waitFor('!document.getElementById("qaHistoryDialog").hidden');
  check(await evaluate(`document.getElementById('rightWorkspace').contains(document.getElementById('qaHistoryDialog')) && document.body.classList.contains('import-open') && !document.body.classList.contains('workspace-collapsed') && document.querySelector('[data-workspace-tab="qa-history"]').getAttribute('aria-selected') === 'true'`), 'Full AI history must open as an embedded right-workspace tab');
  await waitFor('document.querySelector("#qaHistoryBody .qa-thread")');
  check(await evaluate('document.querySelectorAll("#qaHistoryBody .qa-thread").length === 1'), 'Full AI history must group two same-window messages into one conversation');
  check(await evaluate('document.querySelector("#qaHistoryBody .qa-thread-toggle").getAttribute("aria-expanded") === "false" && !document.querySelector("#qaHistoryBody .qa-thread").classList.contains("is-expanded")'), 'Grouped conversation must restore the original collapsed card layout');
  check(await evaluate('document.querySelector("#qaHistoryBody .qa-thread-toggle .qa-thread-title").textContent.trim() === "为什么连续但不可导？" && document.querySelector("#qaHistoryBody .qa-thread-resume").textContent === "继续对话"'), 'Conversation header must show the first question and a resume action');
  check(await evaluate('document.getElementById("qaHistoryTitle").textContent === "AI 记录" && document.getElementById("qaHistoryCount").closest(".dialog-head") && !document.querySelector("#qaHistoryDialog .dialog-desc")'), 'History header must be compact with the summary count and clear action');
  const historyOrder = await evaluate(`(() => {
    const thread = document.querySelector('#qaHistoryBody .qa-thread');
    return Array.from(thread.children).map(node => node.className);
  })()`);
  check(historyOrder.join(',') === 'qa-thread-head,qa-thread-entries' && !historyOrder.includes('qa-history-image'), 'Conversation header must not duplicate the screenshot or contain nested question cards');
  await evaluate('document.querySelector("#qaHistoryBody .qa-thread-toggle").click()');
  const chatLayout = await evaluate(`(() => {
    const rounds = Array.from(document.querySelectorAll('#qaHistoryBody .qa-item'));
    return {
      rounds: rounds.length,
      cardLayout: rounds.every(round => round.querySelector('.qa-item-question') && round.querySelector('.qa-item-answer')),
      answersCollapsed: rounds.every(round => round.querySelector('.qa-item-answer').hidden),
      imageCount: document.querySelectorAll('#qaHistoryBody .qa-history-image').length,
      nestedCards: rounds.filter(round => round.querySelectorAll('.qa-item').length > 0).length,
      excerptBlocks: document.querySelectorAll('#qaHistoryBody .qa-item-excerpt').length,
      historyMath: document.querySelector('#qaHistoryBody .qa-item-answer')?.querySelectorAll('.katex').length || 0,
      courseGroups: document.querySelectorAll('#qaHistoryBody .qa-course-group').length,
      courseTitle: document.querySelector('#qaHistoryBody .qa-course-title').textContent
    };
  })()`);
  check(chatLayout.rounds === 2 && chatLayout.cardLayout && chatLayout.answersCollapsed, 'History must restore the original question and answer cards');
  check(chatLayout.imageCount === 1 && chatLayout.excerptBlocks === 0, 'Screenshot must appear once without extracted-text clutter');
  check(chatLayout.nestedCards === 0 && chatLayout.courseGroups === 1 && chatLayout.courseTitle.includes('高等数学'), 'History must classify conversations under their courseware');
  check(chatLayout.historyMath >= 5, 'Expanded AI history must render saved formulas instead of raw LaTeX');
  await evaluate('document.querySelector("#qaHistoryBody .qa-thread-toggle").click()');
  check(await evaluate('document.querySelector("#qaHistoryBody .qa-thread-entries").hidden'), 'Conversation cards must be collapsible');
  await evaluate('document.querySelector("#qaHistoryBody .qa-thread-toggle").click()');
  check(await evaluate('!document.querySelector("#qaHistoryBody .qa-thread-entries").hidden'), 'Conversation cards must reopen without losing messages');
  await screenshot('02-desktop-history-card-layout');

  await evaluate('document.querySelector("#qaHistoryBody .qa-history-image").click()');
  await waitFor('document.getElementById("imageLightbox").open && document.getElementById("imageLightboxImage").complete && document.getElementById("imageLightboxImage").naturalWidth > 0');
  check(await evaluate('document.getElementById("imageLightboxImage").src === document.querySelector("#qaHistoryBody .qa-history-image img").src'), 'History image must open at full size with the same screenshot');
  check(await evaluate('(() => { const button = document.getElementById("imageLightboxX"); const rect = button.getBoundingClientRect(); return rect.width >= 44 && rect.height >= 44 && rect.top >= 0 && rect.right <= innerWidth; })()'), 'Full-screen image viewer must expose an accessible close button at the top');
  await screenshot('02b-desktop-history-lightbox');
  await evaluate('document.getElementById("imageLightboxX").click()');
  await waitFor('!document.getElementById("imageLightbox").open && !document.getElementById("qaHistoryDialog").hidden');

  await waitFor('document.querySelector("#qaHistoryBody .qa-thread-resume")');
  await evaluate('document.querySelector("#qaHistoryBody .qa-thread-resume").click()');
  await waitFor('document.getElementById("selectionAskDialog").open');
  check(await evaluate(`(() => {
    const bubble = document.querySelector('#selectionAskChat .chat-msg.is-user .chat-bubble');
    return Array.from(bubble.children).map(node => node.className)[0] === 'chat-msg-image';
  })()`), 'Resumed conversation must show the historical screenshot before the restored question');
  check(await evaluate('(() => { const text = document.getElementById("selectionAskDesc").textContent; return text.includes("已恢复") && text.includes("文字上下文") && !/不会重新发送|仅用于回看|不会发送给模型/.test(text); })()'), 'Resumed conversation must confirm restored text context without obsolete image notices');
  check(await evaluate('document.querySelector("#selectionAskChat .chat-msg.is-assistant .chat-text").querySelectorAll(".katex").length >= 5'), 'Resumed AI chat must keep saved formulas rendered');
  await evaluate(`(() => {
    document.getElementById('selectionAskInput').value = '再讲讲左右导数';
    document.getElementById('selectionAskSend').click();
  })()`);
  await waitFor('!document.getElementById("selectionAskInput").disabled && document.getElementById("selectionAskStatus").textContent.includes("已保存到对话历史")');
  if (process.env.QA_BASE_URL) requests.push(...await evaluate('window.__qaRequests.splice(0)'));
  check(requests.length === 3, 'Follow-up must issue exactly one additional request');
  check(!JSON.stringify(requests[2].messages).includes('image_url') && !JSON.stringify(requests[2].messages).includes('data:image/'), 'Follow-up request must contain neither old image content nor data URLs');
  check(stored && stored.excerpt && requests[2].messages.some(message => typeof message.content === 'string' && message.content.includes(stored.excerpt)), 'Restored follow-up must send the saved extracted text without displaying it');
  check(requests[2].messages.length === 6 && requests[2].messages.slice(1, 5).every(message => typeof message.content === 'string'), 'Follow-up must include the restored two-round text context plus the new question');
  await screenshot('03-desktop-resumed-image-history');

  await evaluate('document.getElementById("selectionAskX").click()');
  await waitFor('!document.getElementById("selectionAskDialog").open');
  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="ai"]\').click()');
  await waitFor('document.getElementById("selectionAskDialog").open');
  await evaluate('document.getElementById("selectionAskInput").value = "第二个独立窗口的问题"');
  await evaluate('document.getElementById("selectionAskSend").click()');
  await waitFor('!document.getElementById("selectionAskInput").disabled && document.getElementById("selectionAskStatus").textContent.includes("已保存到对话历史")');
  if (process.env.QA_BASE_URL) requests.push(...await evaluate('window.__qaRequests.splice(0)'));
  check(requests.length === 4 && requests[3].messages.length === 2, 'A new chat window must start with no previous conversation history');
  check(!JSON.stringify(requests[3].messages).includes('为什么连续但不可导') && !JSON.stringify(requests[3].messages).includes('同一窗口再追问一轮'), 'A new chat window must not inherit another window questions');
  const isolatedState = await evaluate(`(async () => {
    const rows = await new Promise((resolve, reject) => {
      const request = indexedDB.open('courseware-quiz');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
        all.onsuccess = () => { resolve(all.result || []); db.close(); };
        all.onerror = () => reject(all.error);
      };
    });
    const threads = new Set(rows.map(row => row.courseId + '::' + row.threadId));
    return { rows: rows.length, threads: threads.size, allClassified: rows.every(row => row.courseId && row.courseSummary) };
  })()`);
  check(isolatedState.rows === 4 && isolatedState.threads === 2 && isolatedState.allClassified, 'Two same-course chat windows must persist as two isolated classified conversations');
  for (let i = 0; i < 6; i++) {
    await evaluate(`document.getElementById('selectionAskInput').value = '连续追问 ${i + 1}'; document.getElementById('selectionAskSend').click()`);
    await waitFor('!document.getElementById("selectionAskInput").disabled && document.getElementById("selectionAskStatus").textContent.includes("已保存到对话历史")');
    if (process.env.QA_BASE_URL) requests.push(...await evaluate('window.__qaRequests.splice(0)'));
  }
  check(requests[requests.length - 1].messages.length === 12, 'A long conversation must send only ten recent context messages plus system and current question');
  check(!JSON.stringify(requests[requests.length - 1].messages).includes('第二个独立窗口的问题'), 'Old context beyond ten messages must be omitted');

  const historyFailure = await evaluate(`(async () => {
    const countRows = () => new Promise((resolve, reject) => {
      const request = indexedDB.open('courseware-quiz');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
        all.onsuccess = () => { resolve(all.result.length); db.close(); };
        all.onerror = () => reject(all.error);
      };
    });
    const before = await countRows();
    const originalPut = IDBObjectStore.prototype.put;
    let failedWrites = 0;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'qa') {
        failedWrites++;
        throw new DOMException('Simulated history write failure', 'QuotaExceededError');
      }
      return originalPut.call(this, value, key);
    };
    try {
      document.getElementById('selectionAskInput').value = '历史写入失败时也要如实提示';
      document.getElementById('selectionAskSend').click();
      for (let i = 0; i < 160; i++) {
        if (document.getElementById('selectionAskStatus').textContent.includes('历史保存失败')) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    } finally {
      IDBObjectStore.prototype.put = originalPut;
    }
    return {
      before,
      after: await countRows(),
      failedWrites,
      status: document.getElementById('selectionAskStatus').textContent,
      answerKept: document.querySelectorAll('#selectionAskChat .chat-msg.is-assistant .chat-text').length >= 2
    };
  })()`);
  check(historyFailure.failedWrites > 0, 'QA write-failure test must exercise the history store');
  check(historyFailure.after === historyFailure.before, 'Failed QA writes must not increase persisted history');
  check(historyFailure.status.includes('回答完成') && historyFailure.status.includes('历史保存失败') && !historyFailure.status.includes('已保存'), 'AI must report a history write failure instead of claiming success');
  check(historyFailure.answerKept, 'AI must keep the visible answer when history persistence fails');

  await evaluate('document.getElementById("selectionAskClose").click()');
  await waitFor('!document.getElementById("selectionAskDialog").open');
  await evaluate(`(() => {
    window.confirm = () => true;
    const validImage = ${JSON.stringify(stored.imageDataUrl)};
    const payload = {
      app: 'courseware-quiz', kind: 'backup', version: 3, createdAt: Date.now(),
      records: [], history: [], vocab: [],
      qa: [
        { id: 'qa-safe-valid', createdAt: Date.now() + 2, title: '安全图片', courseId: 'course-safe', courseSummary: '安全图片课程概述。', threadId: 'safe-valid', kind: 'region', excerpt: '左右极限', question: '有效截图记录', answer: '有效回答', round: 1, stopped: false, imageDataUrl: validImage },
        { id: 'qa-safe-invalid', createdAt: Date.now() + 3, title: '非法图片', courseId: 'course-invalid', courseSummary: '非法图片课程概述。', threadId: 'safe-invalid', kind: 'image', excerpt: '', question: '非法截图记录', answer: '安全回答', round: 1, stopped: false, imageDataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+' },
        { id: 'qa-safe-external', createdAt: Date.now() + 4, title: '外链图片', courseId: 'course-external', courseSummary: '外链图片课程概述。', threadId: 'safe-external', kind: 'image', excerpt: '', question: '外链截图记录', answer: '安全回答', round: 1, stopped: false, imageDataUrl: 'https://example.com/tracker.png' }
      ]
    };
    const transfer = new DataTransfer();
    transfer.items.add(new File([JSON.stringify(payload)], 'qa-images.json', { type: 'application/json' }));
    const input = document.getElementById('importBackup');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(`(async () => {
    const rows = await new Promise((resolve, reject) => {
      const request = indexedDB.open('courseware-quiz');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
        all.onsuccess = () => { resolve(all.result || []); db.close(); };
      };
    });
    return rows.some(row => row.id === 'qa-safe-external');
  })()`);
  const importedImages = await evaluate(`(async () => {
    const rows = await new Promise((resolve, reject) => {
      const request = indexedDB.open('courseware-quiz');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
        all.onsuccess = () => { resolve(all.result || []); db.close(); };
      };
    });
    return {
      valid: (rows.find(row => row.id === 'qa-safe-valid') || {}).imageDataUrl || '',
      invalid: (rows.find(row => row.id === 'qa-safe-invalid') || {}).imageDataUrl || '',
      external: (rows.find(row => row.id === 'qa-safe-external') || {}).imageDataUrl || ''
    };
  })()`);
  check(importedImages.valid.startsWith('data:image/png;base64,'), 'Backup import must preserve a valid raster screenshot');
  check(!importedImages.invalid && !importedImages.external, 'Backup import must reject SVG and external image URLs');

  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="history"]\').click()');
  await waitFor('!document.getElementById("qaHistoryDialog").hidden');
  await waitFor('document.querySelectorAll("#qaHistoryBody .qa-thread").length === 5');
  const renderedImageState = await evaluate(`(async () => {
    const rows = await new Promise((resolve, reject) => {
      const request = indexedDB.open('courseware-quiz');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('qa', 'readonly').objectStore('qa').getAll();
        all.onsuccess = () => { resolve(all.result || []); db.close(); };
        all.onerror = () => reject(all.error);
      };
    });
    const images = Array.from(document.querySelectorAll('#qaHistoryBody .qa-history-image img')).map(image => image.src);
    return {
      validRows: rows.filter(row => row.imageDataUrl).length,
      rendered: images.length,
      unique: new Set(images).size,
      duplicatedRounds: Array.from(document.querySelectorAll('#qaHistoryBody .qa-item')).filter(round => round.querySelectorAll('.qa-history-image').length > 1).length,
      courseGroups: document.querySelectorAll('#qaHistoryBody .qa-course-group').length,
      originalThreads: Array.from(document.querySelectorAll('#qaHistoryBody .qa-course-group')).find(group => group.querySelector('.qa-course-title').textContent.includes('高等数学')).querySelectorAll('.qa-thread').length
    };
  })()`);
  check(renderedImageState.rendered === renderedImageState.validRows && renderedImageState.rendered === 3 && renderedImageState.duplicatedRounds === 0, 'History UI must render each valid raster record once without duplicate screenshots inside a message');
  await evaluate('document.getElementById("qaHistoryX").click()');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate('document.getElementById("homeButton").click()');
  await waitFor('document.getElementById("homeDialog").open');
  await evaluate('document.querySelector(\'[data-home-action="history"]\').click()');
  await waitFor('!document.getElementById("qaHistoryDialog").hidden');
  await waitFor('document.querySelectorAll("#qaHistoryBody .qa-thread").length === 5');
  const mobile = await evaluate(`(() => {
    const panel = document.getElementById('qaHistoryDialog').getBoundingClientRect();
    return {
      width: panel.width,
      workspaceWidth: document.getElementById('rightWorkspace').clientWidth,
      left: panel.left,
      right: panel.right,
      viewport: innerWidth,
      noPageOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
      imageCount: document.querySelectorAll('#qaHistoryBody .qa-history-image').length
    };
  })()`);
  check(Math.abs(mobile.width - mobile.workspaceWidth) < 1 && mobile.left >= 0 && mobile.right <= mobile.viewport + 1 && mobile.noPageOverflow, 'Mobile image history panel must fill the workspace width and fit the viewport without page overflow');
  await screenshot('04-mobile-history-images');
  await evaluate('document.querySelector("#qaHistoryBody .qa-history-image").click()');
  await waitFor('document.getElementById("imageLightbox").open');
  check(await evaluate('(() => { const dialog = document.getElementById("imageLightbox").getBoundingClientRect(); const button = document.getElementById("imageLightboxX").getBoundingClientRect(); return dialog.left <= 1 && dialog.right >= innerWidth - 1 && button.top >= 0 && button.right <= innerWidth; })()'), 'Mobile full-screen image viewer and close button must fit the viewport');
  await screenshot('04b-mobile-history-lightbox');
  await evaluate('document.getElementById("imageLightboxX").click()');
  await waitFor('!document.getElementById("imageLightbox").open');

  check(exceptions.length === 0, 'Runtime exceptions: ' + exceptions.join(' | '));
  const relevantConsoleErrors = consoleErrors.filter(message => !/favicon|ERR_FILE_NOT_FOUND/.test(message));
  check(relevantConsoleErrors.length === 0, 'Console errors: ' + relevantConsoleErrors.join(' | '));
  console.log(JSON.stringify({
    url: baseUrl,
    requestCount: requests.length,
    storedImageChars: stored && stored.imageDataUrl ? stored.imageDataUrl.length : 0,
    messageOrder,
    historyOrder,
    chatLayout,
    isolatedState,
    importedImages: { valid: !!importedImages.valid, invalid: !!importedImages.invalid, external: !!importedImages.external },
    renderedImageState,
    mobile,
    historyFailure,
    failures,
    exceptions,
    consoleErrors: relevantConsoleErrors,
    screenshots: outputDir
  }, null, 2));
}

run().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  if (ws) ws.close();
  if (targetId) await fetch('http://127.0.0.1:9222/json/close/' + targetId).catch(() => {});
  if (staticServer) await new Promise(resolve => staticServer.close(resolve));
  if (mockServer) await new Promise(resolve => mockServer.close(resolve));
  if (failures.length) process.exitCode = 1;
});
