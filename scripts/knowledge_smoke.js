const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const fixturePath = path.join(__dirname, 'qa-fixtures', 'mit-calculus-case.txt');
const outputDir = path.join(__dirname, 'knowledge-shots');
const fixture = fs.readFileSync(fixturePath, 'utf8');
const failures = [];
const exceptions = [];
const consoleErrors = [];
const requests = [];
let seq = 0;
let ws;
let targetId;
let staticServer;
let mockServer;
let baseUrl;
let mockUrl;

const outline = {
  title: '连续但不可导的分段函数',
  modules: [{
    title: '分段函数的连续与可导',
    summary: '在分界点分别检查左右极限、函数值和左右导数。',
    source: 'Both pieces are continuous, so the only possible discontinuity is at x = 0.',
    sections: [
      {
        title: '分界点连续性',
        source: 'For continuity at 0, the limits must agree with f(0), hence b = 0.',
        candidates: [
          {
            text: '连续要求左右极限与函数值一致',
            explanation: '分段函数在分界点连续，必须同时满足函数值有定义、左右极限都存在且相等，并且共同极限等于函数值。任何一项不满足都会间断。',
            example: '右侧直线在 0 点的值为 b，左侧正弦极限为 0，因此 b 必须为 0。',
            source: 'For continuity at 0, the limits must agree with f(0), hence b = 0.',
            importance: 'core',
            kind: 'condition'
          },
          {
            text: '右极限由线性支路在零点的值给出',
            explanation: '线性函数 ax+b 连续，所以从右侧趋近 0 时极限等于 b。',
            example: '右极限为 b。',
            source: 'The right-hand limit is lim_{x->0+} (ax+b) = b.',
            importance: 'supporting',
            kind: 'formula'
          }
        ]
      },
      {
        title: '分界点可导性',
        source: 'For differentiability, the left and right derivatives must agree, so a = 2 would make the graph smooth.',
        candidates: [
          {
            text: '可导要求左右导数存在且相等',
            explanation: '分界点可导不仅要求两支都可导，还要求左右导数相等；相等时切线唯一，不相等时出现尖角。',
            example: '右支斜率为 a，左支斜率为 2，所以 a=2 时光滑。',
            source: 'For differentiability, the left and right derivatives must agree, so a = 2 would make the graph smooth.',
            importance: 'core',
            kind: 'condition'
          },
          {
            text: 'b 等于零且 a 不等于二时连续但不可导',
            explanation: '先令 b=0 保证连续，再要求 a≠2 使左右导数不同，得到尖角。',
            example: 'a=1、b=0 是满足条件的一组参数。',
            source: 'Therefore f is continuous but not differentiable for b = 0 and any a other than 2.',
            importance: 'core',
            kind: 'fact'
          }
        ]
      }
    ]
  }]
};

const pack = {
  title: '连续但不可导的分段函数',
  modules: [{
    title: '分段函数的连续与可导',
    summary: '在分界点分别检查左右极限、函数值和左右导数。',
    source: 'Both pieces are continuous, so the only possible discontinuity is at x = 0.',
    sections: [
      {
        title: '分界点连续性',
        source: 'The right-hand limit is lim_{x->0+} (ax+b) = b.',
        points: [
          {
            text: '左右极限存在且相等是连续的前提',
            detail: '两支函数各自连续，但拼接后仍要检查分界点。右侧极限为 $b$，左侧极限为 $0$；二者相等后再核对 $f(0)$，才能判定连续。',
            formula: '\\lim_{x\\to 0^+}f(x)=\\lim_{x\\to 0^-}f(x)=f(0)',
            conditions: ['左右极限都存在', '左右极限相等', '极限值等于 f(0)'],
            steps: ['分别计算左右极限', '比较两侧结果', '核对分界点函数值'],
            pitfalls: ['只看函数在零点有定义', '把两侧极限取平均数'],
            example: '右极限为 b，左极限为 0，因此 b=0。',
            source: 'The right-hand limit is lim_{x->0+} (ax+b) = b.',
            kind: 'condition'
          }
        ]
      },
      {
        title: '分界点可导性',
        source: 'The slope of the right-hand line is a. The slope of sin(2x) at 0 is 2 cos(0) = 2.',
        points: [
          {
            text: '左右导数相等才具有唯一切线',
            detail: '右支 $ax$ 的斜率为 $a$，左支 $\\sin(2x)$ 在零点的导数为 $2$。只有 $a=2$ 时两侧斜率一致，图形才光滑；否则出现尖角。',
            formula: 'f\'(0^-)=2,\\quad f\'(0^+)=a',
            conditions: ['左右支在零点附近可导', '左右导数都存在', '左右导数相等'],
            steps: ['求左支在零点的导数', '求右支在零点的导数', '比较左右导数'],
            pitfalls: ['只检查一侧导数', '把连续误当成可导'],
            example: 'a=1、b=0 时左右斜率为 2 和 1，因此不可导。',
            source: 'The slope of the right-hand line is a. The slope of sin(2x) at 0 is 2 cos(0) = 2.',
            kind: 'comparison'
          },
          {
            text: 'b 等于零且 a 不等于二时连续但不可导',
            detail: '连续性确定 $b=0$，可导性分析说明 $a=2$ 时光滑，因此取 $a\\ne2$ 就得到连续但不可导。两个条件必须同时成立。',
            conditions: ['b=0', 'a≠2'],
            pitfalls: ['只满足 b=0 就断言不可导', '忽略 a=2 时光滑'],
            example: 'a=3、b=0 时函数连续但在零点有尖角。',
            source: 'Therefore f is continuous but not differentiable for b = 0 and any a other than 2.',
            kind: 'fact'
          }
        ]
      }
    ],
    questions: [
      {
        type: 'blank',
        question: '为使分段函数在 $x=0$ 连续，常数 $b=$______。',
        answer: '0',
        acceptable: ['b=0'],
        explanation: '左右极限分别为 b 和 0，连续要求二者相等。',
        source: 'For continuity at 0, the limits must agree with f(0), hence b = 0.',
        link: { section: 1, point: 1 }
      },
      {
        type: 'choice',
        question: '当 $b=0$ 时，函数在 $x=0$ 连续但不可导的条件是：',
        options: ['a=0', 'a=1', 'a=2', 'a=4'],
        answer: 'B',
        explanation: '左导数为 2，右导数为 a；a≠2 时左右导数不同。选项中只有 a=1 满足。',
        source: 'Therefore f is continuous but not differentiable for b = 0 and any a other than 2.',
        link: { section: 2, point: 2 }
      }
    ]
  }]
};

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
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        req.destroy();
        return;
      }
    });
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch (error) {
        sendJson(res, 400, { error: 'invalid json' });
        return;
      }
      requests.push({
        authorization: req.headers.authorization || '',
        body,
        messages: body.messages || []
      });
      if (requests.length > 2) {
        sendJson(res, 500, { error: 'unexpected extra request' });
        return;
      }
      const content = JSON.stringify(requests.length === 1 ? outline : pack);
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

const pending = new Map();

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
  throw new Error('Timed out waiting for: ' + expression);
}

async function setViewport(width, height, mobile = false) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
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

async function run() {
  fs.mkdirSync(outputDir, { recursive: true });
  await startStaticServer();
  baseUrl = 'http://127.0.0.1:' + staticServer.address().port;
  await startMockServer();
  mockUrl = 'http://127.0.0.1:' + mockServer.address().port + '/v1';
  await openTarget();
  await setViewport(1440, 1000);
  await resetFresh();

  await evaluate(`(() => {
    const provider = document.getElementById('apiProvider');
    provider.value = 'custom';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('apiBaseUrl').value = ${JSON.stringify(mockUrl)};
    document.getElementById('modelName').value = 'qa-calculus-model';
    document.getElementById('apiKey').value = 'qa-secret-key';
    document.getElementById('rememberKey').checked = false;
    document.getElementById('rememberKey').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('outputLanguage').value = 'zh';
    document.getElementById('deepMode').checked = true;
    document.getElementById('jsonMode').checked = true;
    document.getElementById('courseware').value = ${JSON.stringify(fixture)};
    document.getElementById('courseware').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('generate').click();
  })()`);

  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden', 30000);
  const initialPointCount = await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .point").length');
  if (initialPointCount !== 5) {
    console.error('Generated DOM: ' + JSON.stringify(await evaluate(`({
      title: document.getElementById('resultTitle').textContent,
      status: document.getElementById('status').textContent,
      error: document.getElementById('errorText').textContent,
      points: document.querySelector('.module-pane:not([hidden])').textContent
    })`)));
  }
  await waitFor('document.querySelectorAll(".module-pane:not([hidden]) .point").length === 5');

  check(requests.length === 2, 'Deep extraction must make exactly two model requests');
  check(requests[0] && requests[0].authorization === 'Bearer qa-secret-key', 'Mock request must receive the configured test key');
  check(requests[0] && requests[0].body.stream === true, 'Model request must use streaming mode');
  check(requests[0] && requests[0].body.response_format.type === 'json_object', 'JSON mode must request a JSON object');
  check(requests.every(item => JSON.stringify(item.messages).includes('sin(2x)')), 'Both extraction stages must receive the calculus material');
  check(requests[0] && requests[0].messages[0].content.includes('材料规模：短材料'), 'Prompt density must adapt to short source material');
  check(requests[1] && requests[1].messages[1].content.includes('<outline>'), 'Second stage must receive the candidate outline');
  check(await evaluate('document.querySelector(".module-pane:not([hidden])").textContent.includes("连续要求左右极限与函数值一致")'), 'Locally omitted core knowledge point must be restored');
  check(await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .point").length === 5'), 'Generated module must contain five knowledge points after restoration');
  check(await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .katex").length >= 2'), 'KaTeX must render inline and block formulas');
  check(await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .point-formula").length >= 2'), 'Structured formula fields must render as formula blocks');
  check(await evaluate('["成立条件", "关键步骤", "常见错误"].every(label => document.querySelector(".module-pane:not([hidden])").textContent.includes(label))'), 'Conditions, steps and pitfalls must be visible');
  check(await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .module-tab-panel[hidden] .question").length === 2'), 'Both generated questions must remain available');
  check(await evaluate('!JSON.stringify(localStorage).includes("qa-secret-key")'), 'API key must not persist when remember is unchecked');
  check(await evaluate('!document.getElementById("status").textContent.includes("qa-secret-key")'), 'API key must not appear in page status');
  await screenshot('00-desktop-generated-calculus');

  const historyPrivacy = await evaluate(`(async () => {
    for (let i = 0; i < 100; i++) {
      const rows = await new Promise((resolve, reject) => {
        const request = indexedDB.open('courseware-quiz');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('records')) { resolve([]); db.close(); return; }
          const tx = db.transaction('records', 'readonly');
          const all = tx.objectStore('records').getAll();
          all.onsuccess = () => { resolve(all.result || []); db.close(); };
          all.onerror = () => reject(all.error);
        };
      });
      if (rows.length) return rows;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return [];
  })()`);
  check(historyPrivacy.length > 0, 'Generated course must be saved to local history');
  check(!JSON.stringify(historyPrivacy).includes('qa-secret-key'), 'History must not contain the API key');
  check(!JSON.stringify(historyPrivacy).includes(fixture), 'History must not contain the original courseware text');

  await evaluate('document.getElementById("dockKnowledge").click()');
  await waitFor('!document.getElementById("knowledgeBase").hidden');
  check(await evaluate('document.querySelectorAll("#knowledgeBase .kb-point").length === 5'), 'Knowledge collection must include the restored points');
  await evaluate(`(() => {
    const input = document.getElementById('kbSearch');
    input.value = '只检查一侧导数';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  check(await evaluate('document.getElementById("kbCount").textContent.includes("匹配 1 / 5")'), 'Knowledge search must index structured pitfalls');
  await evaluate(`(() => {
    const input = document.getElementById('kbSearch');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  await evaluate('document.querySelector("#studyNav .nav-module").click()');
  await waitFor('!document.getElementById("resultSection").hidden');
  const recall = await evaluate(`(() => {
    const point = document.querySelector('.module-pane:not([hidden]) .point');
    const button = Array.from(point.querySelectorAll('button')).find(item => item.textContent === '自由回忆');
    button.click();
    const hidden = Array.from(point.querySelectorAll('.point-detail, .point-formula, .point-meta, .point-example, .point-source')).every(item => item.hidden);
    const reveal = Array.from(point.querySelectorAll('button')).find(item => item.textContent.includes('显示'));
    if (reveal) reveal.click();
    return { hidden, revealed: Array.from(point.querySelectorAll('.point-detail, .point-formula, .point-meta, .point-example, .point-source')).every(item => !item.hidden) };
  })()`);
  check(recall.hidden, 'Free recall must hide structured point details');
  check(recall.revealed, 'Free recall must reveal structured point details again');

  await evaluate('document.getElementById("dockReview").click()');
  await waitFor('!document.getElementById("reviewView").hidden');
  await evaluate(`(() => {
    const start = Array.from(document.querySelectorAll('#reviewFilters button')).find(button => button.textContent.indexOf('开始复习') === 0);
    if (!start || start.disabled) throw new Error('No due flashcards');
    start.click();
  })()`);
  await waitFor('!document.getElementById("flashStage").hidden');
  await evaluate('document.getElementById("flashCard").click()');
  await waitFor('document.querySelector("#flashCard .flash-back")');
  check(await evaluate('document.getElementById("flashCard").textContent.includes("讲解")'), 'Flashcard back must include structured knowledge details');

  await evaluate('document.getElementById("exportPdf").click()');
  await waitFor('document.getElementById("pdfDialog").open');
  const pdfResult = await evaluate(`(async () => {
    const originalCreate = URL.createObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    let pdfBlob = null;
    URL.createObjectURL = blob => { if (blob && blob.type === 'application/pdf') pdfBlob = blob; return originalCreate.call(URL, blob); };
    HTMLAnchorElement.prototype.click = function () { if (this.download) return; return originalClick.call(this); };
    window.showSaveFilePicker = undefined;
    try {
      document.getElementById('pdfSave').click();
      for (let i = 0; i < 200 && !document.getElementById('pdfStatus').textContent.includes('已保存'); i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (!pdfBlob) return { saved: false };
      const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
      const task = window.pdfjsLib.getDocument({ data: bytes });
      const doc = await task.promise;
      return { saved: document.getElementById('pdfStatus').textContent.includes('已保存'), size: pdfBlob.size, pages: doc.numPages };
    } finally {
      URL.createObjectURL = originalCreate;
      HTMLAnchorElement.prototype.click = originalClick;
    }
  })()`);
  check(pdfResult.saved, 'PDF outline export must complete without a print dialog');
  check(pdfResult.size > 10000 && pdfResult.pages > 0, 'PDF export must produce a readable multi-object document');
  await evaluate('document.getElementById("pdfX").click()');

  await setViewport(390, 844, true);
  await new Promise(resolve => setTimeout(resolve, 300));
  await evaluate('document.querySelector("#studyNav .nav-module").click()');
  await waitFor('!document.getElementById("resultSection").hidden');
  check(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Mobile formula view must not overflow horizontally');
  check(await evaluate('document.getElementById("learningDock").getBoundingClientRect().bottom <= innerHeight + 1'), 'Mobile learning dock must remain inside the viewport');
  await screenshot('01-mobile-generated-course');
  await setViewport(1440, 1000, false);

  const legacy = {
    app: 'courseware-quiz',
    kind: 'backup',
    version: 1,
    createdAt: Date.now(),
    deep: false,
    data: {
      title: '旧版兼容课件',
      modules: [{
        title: '旧模块',
        summary: '旧记录没有结构化字段',
        source: '旧原文',
        sections: [{
          title: '旧小节',
          source: '旧原文',
          points: [{ text: '旧知识点', detail: '旧讲解', example: '', source: '旧原文' }]
        }],
        questions: [{ type: 'judge', question: '旧题', answer: true, explanation: '旧解析', source: '旧原文', link: { section: 1, point: 1 } }]
      }]
    },
    history: [],
    records: []
  };
  await evaluate(`(() => {
    window.confirm = () => true;
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(legacy))}], 'legacy.json', { type: 'application/json' }));
    const input = document.getElementById('importBackup');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('document.getElementById("resultTitle").textContent.includes("旧版兼容课件")');
  check(await evaluate('document.querySelector(".module-pane:not([hidden])").textContent.includes("旧知识点")'), 'Legacy backup must still render old knowledge points');
  check(await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .point-formula").length === 0'), 'Legacy points without formulas must render cleanly');
  check(await evaluate('document.querySelectorAll(".module-pane:not([hidden]) .question").length === 1'), 'Legacy backup questions must remain answerable');

  await resetFresh();
  await evaluate('document.querySelector(".demo-load").click()');
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');
  await evaluate('document.querySelector(".module-pane:not([hidden]) .module-tab[data-tab=knowledge]").click()');
  const demo = await evaluate(`(() => ({
    title: document.getElementById('resultTitle').textContent,
    modules: document.querySelectorAll('.module-pane').length,
    sections: document.querySelector('.module-pane:not([hidden])').querySelectorAll('.section-block').length,
    points: document.querySelector('.module-pane:not([hidden])').querySelectorAll('.point').length,
    katex: document.querySelector('.module-pane:not([hidden])').querySelectorAll('.katex').length,
    displays: document.querySelector('.module-pane:not([hidden])').querySelectorAll('.katex-display').length,
    conditions: document.querySelector('.module-pane:not([hidden])').textContent.includes('成立条件'),
    pitfalls: document.querySelector('.module-pane:not([hidden])').textContent.includes('常见错误')
  }))()`);
  for (let moduleIndex = 1; moduleIndex < demo.modules; moduleIndex += 1) {
    await evaluate(`document.querySelector('.nav-module[data-module-index="${moduleIndex}"]').click()`);
    await waitFor(`!document.querySelector('.module-pane[data-module-index="${moduleIndex}"]').hidden && document.querySelector('.module-pane[data-module-index="${moduleIndex}"] .point')`);
    const counts = await evaluate(`(() => ({
      sections: document.querySelector('.module-pane[data-module-index="${moduleIndex}"]').querySelectorAll('.section-block').length,
      points: document.querySelector('.module-pane[data-module-index="${moduleIndex}"]').querySelectorAll('.point').length
    }))()`);
    demo.sections += counts.sections;
    demo.points += counts.points;
  }
  await evaluate('document.querySelector(".nav-module[data-module-index=\\"0\\"]").click()');
  await waitFor('!document.querySelector(\'.module-pane[data-module-index="0"]\').hidden');
  check(demo.title.includes('高等数学'), 'Built-in demo must use university calculus');
  check(demo.modules === 3, 'Built-in demo must contain three modules');
  check(demo.sections >= 6, 'Built-in demo must contain a dense section hierarchy');
  check(demo.points >= 15, 'Built-in demo must demonstrate a dense knowledge hierarchy');
  check(demo.katex >= 5 && demo.displays >= 1, 'Built-in demo must render inline and display formulas');
  check(demo.conditions && demo.pitfalls, 'Built-in demo must show conditions and pitfalls');
  await screenshot('02-desktop-math-demo');
  await setViewport(390, 844, true);
  await new Promise(resolve => setTimeout(resolve, 300));
  check(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Mobile math demo must not overflow horizontally');
  await screenshot('03-mobile-math-demo');

  check(exceptions.length === 0, 'Runtime exceptions: ' + exceptions.join(' | '));
  const relevantConsoleErrors = consoleErrors.filter(message => !/favicon|ERR_FILE_NOT_FOUND/.test(message));
  check(relevantConsoleErrors.length === 0, 'Console errors: ' + relevantConsoleErrors.join(' | '));
  console.log(JSON.stringify({
    url: baseUrl,
    fixture: fixturePath,
    requestCount: requests.length,
    restoredCorePoints: 2,
    historyRows: historyPrivacy.length,
    pdf: pdfResult,
    demo,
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
