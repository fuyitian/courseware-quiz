const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(__dirname, 'learning-path-shots');
const failures = [];
const exceptions = [];
const consoleErrors = [];
const requests = [];
const pathResponses = [];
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
  const types = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.json': 'application/json;charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  staticServer = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, baseUrl || 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(root, relative);
    if (!filePath.startsWith(root + path.sep) && filePath !== path.join(root, 'index.html')) return res.writeHead(403).end();
    fs.readFile(filePath, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': types[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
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
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(new URL(req.url, mockUrl || 'http://127.0.0.1').pathname)) return sendJson(res, 404, { error: 'not found' });
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch (error) { return sendJson(res, 400, { error: 'invalid json' }); }
      requests.push(body);
      const pathRequest = JSON.stringify(body).includes('设计由浅入深的学习路径');
      let pathContent = '';
      if (pathRequest) {
        const prompt = body.messages[body.messages.length - 1].content;
        const payload = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
        const ids = payload.map(point => point.id);
        const stages = [0, 1, 2].map(index => ({ title: '测试阶段 ' + (index + 1), goal: '先理解再练习', points: ids.filter((_, pointIndex) => pointIndex % 3 === index) }));
        pathContent = JSON.stringify({ stages, prerequisites: ids.length > 1 ? [{ source: ids[0], target: ids[1] }] : [] });
      }
      const content = pathRequest ? pathContent : '学习路径测试回答。';
      if (pathRequest) pathResponses.push(content);
      res.writeHead(200, { 'Content-Type': 'text/event-stream;charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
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
    ws.send(JSON.stringify({ id, method, params }), error => { if (error) { clearTimeout(timer); reject(error); } });
    pending.set(id, { resolve, reject, timer });
  });
}

async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error((result.exceptionDetails.exception || {}).description || result.exceptionDetails.text);
  return result.result.value;
}

async function fulfillMockRequest(requestId, request) {
  const headers = [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
    { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' }
  ];
  if (request.method === 'OPTIONS') {
    await cdp('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: headers });
    return;
  }
  let body;
  try { body = JSON.parse(request.postData || '{}'); } catch (error) { body = {}; }
  requests.push(body);
  const pathRequest = JSON.stringify(body).includes('设计由浅入深的学习路径');
  let pathContent = '';
  if (pathRequest) {
    const prompt = body.messages[body.messages.length - 1].content;
    const payload = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
    const ids = payload.map(point => point.id);
    const stages = [0, 1, 2].map(index => ({ title: '测试阶段 ' + (index + 1), goal: '先理解再练习', points: ids.filter((_, pointIndex) => pointIndex % 3 === index) }));
    pathContent = JSON.stringify({ stages, prerequisites: ids.length > 1 ? [{ source: ids[0], target: ids[1] }] : [] });
  }
  const content = pathRequest ? pathContent : '学习路径测试回答。';
  if (pathRequest) pathResponses.push(content);
  const response = 'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] }) + '\n\n' +
    'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n' +
    'data: [DONE]\n\n';
  headers.push({ name: 'Content-Type', value: 'text/event-stream;charset=utf-8' });
  headers.push({ name: 'Cache-Control', value: 'no-store' });
  await cdp('Fetch.fulfillRequest', {
    requestId,
    responseCode: 200,
    responseHeaders: headers,
    body: Buffer.from(response).toString('base64')
  });
}

async function waitFor(expression, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for: ' + expression + '; state=' + await evaluate(`JSON.stringify({
    mapHidden: document.getElementById('knowledgeMap') && document.getElementById('knowledgeMap').hidden,
    activeModule: document.querySelector('.module-pane:not([hidden])') && document.querySelector('.module-pane:not([hidden])').dataset.moduleIndex,
    activeTab: document.querySelector('.module-pane:not([hidden]) .module-tab.is-active') && document.querySelector('.module-pane:not([hidden]) .module-tab.is-active').dataset.tab,
    targets: document.querySelectorAll('.module-pane:not([hidden]) .point.is-target').length,
    pathPoints: document.querySelectorAll('#pathStages .path-point').length
  })`));
}

async function screenshot(name) {
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputDir, name + '.png'), Buffer.from(shot.data, 'base64'));
}

async function pointerClick(selector) {
  const measure = `(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!button || button.disabled) return null;
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = button.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const hit = document.elementFromPoint(x, y);
    return { x, y, hittable: !!hit && (hit === button || button.contains(hit)), rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, hit: hit ? { tag: hit.tagName, id: hit.id, cls: hit.className } : null };
  })()`;
  await evaluate(measure);
  await evaluate(`new Promise(resolve => {
    const button = document.querySelector(${JSON.stringify(selector)});
    let previous = '';
    let stable = 0;
    const started = performance.now();
    function frame() {
      const rect = button.getBoundingClientRect();
      const current = [rect.left, rect.top, rect.width, rect.height].map(value => value.toFixed(1)).join(',');
      stable = current === previous ? stable + 1 : 0;
      previous = current;
      if (stable >= 8 || performance.now() - started >= 1200) return resolve();
      requestAnimationFrame(frame);
    }
    frame();
  })`);
  const point = await evaluate(measure);
  if (!point || !point.hittable) throw new Error('Button is not hittable: ' + selector + '; point=' + JSON.stringify(point));
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'left', buttons: 0 });
  for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) {
    await cdp('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1 });
  }
}

async function demoIsClosedBook() {
  return evaluate(`(() => {
    const questions = Array.from(document.querySelectorAll('.module-pane:not([hidden]) .question'));
    return questions.length > 0 && questions.every(question => {
      const reset = Array.from(question.querySelectorAll('button')).find(button => button.textContent === '重答');
      const grade = Array.from(question.querySelectorAll('button')).find(button => button.textContent === '对答案');
      return !question.classList.contains('is-correct') && !question.classList.contains('is-wrong') &&
        question.querySelector('.feedback').hidden && reset && reset.hidden && grade && !grade.disabled &&
        Array.from(question.querySelectorAll('.option input')).every(input => !input.checked) &&
        Array.from(question.querySelectorAll('.blank-input')).every(input => input.value === '');
    });
  })()`);
}

async function openTarget() {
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
    if (message.method === 'Fetch.requestPaused') {
      fulfillMockRequest(message.params.requestId, message.params.request).catch(error => exceptions.push(error.stack || error.message));
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') consoleErrors.push(message.params.args.map(arg => arg.value || arg.description).join(' '));
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
}

async function qaRows() {
  return evaluate(`new Promise((resolve, reject) => {
    const open = indexedDB.open('courseware-quiz', 6);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('qa', 'readonly').objectStore('qa').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  })`);
}

async function mapState() {
  return evaluate(`new Promise((resolve, reject) => {
    const open = indexedDB.open('courseware-quiz', 6);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state');
      request.onsuccess = () => resolve(request.result ? request.result.value : null);
      request.onerror = () => reject(request.error);
    };
  })`);
}

async function run() {
  fs.mkdirSync(outputDir, { recursive: true });
  if (process.env.QA_BASE_URL) {
    baseUrl = process.env.QA_BASE_URL.replace(/\/$/, '');
    mockUrl = 'https://qa.local/v1';
  } else {
    await startStaticServer();
    baseUrl = 'http://127.0.0.1:' + staticServer.address().port;
    await startMockServer();
    mockUrl = 'http://127.0.0.1:' + mockServer.address().port + '/v1';
  }
  await openTarget();
  if (process.env.QA_BASE_URL) {
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://qa.local/*', requestStage: 'Request' }] });
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_path=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("generate")');
  await cdp('Storage.clearDataForOrigin', { origin: new URL(baseUrl).origin, storageTypes: 'indexeddb,local_storage,cache_storage' });
  await evaluate('localStorage.clear()');
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_reset=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("generate")');

  await evaluate(`(() => {
    const provider = document.getElementById('apiProvider');
    provider.value = 'custom';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('apiBaseUrl').value = ${JSON.stringify(mockUrl)};
    document.getElementById('modelName').value = 'learning-path-model';
    document.getElementById('apiKey').value = 'path-test-secret';
    document.getElementById('rememberKey').checked = false;
    document.querySelector('.demo-load').click();
  })()`);
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');

  check(await demoIsClosedBook(), '内置示例载入后必须保持闭卷：不预填答案、不判分、不展示答案解析');
  check(await evaluate(`Array.from(document.querySelectorAll('.nav-module .nav-progress')).every(item => /^0\\//.test(item.textContent))`), '示例所有模块的已判分进度必须从 0 开始');
  await evaluate('document.querySelector(\'.nav-module[data-module-index="1"]\').click()');
  await waitFor('!document.querySelector(\'.module-pane[data-module-index="1"]\').hidden');
  await evaluate('document.querySelector(\'.module-pane[data-module-index="1"] .module-tab[data-tab="quiz"]\').click()');
  await waitFor('document.querySelector(\'.module-pane[data-module-index="1"]:not([hidden]) .question\')');
  check(await demoIsClosedBook(), '懒渲染的后续模块也不得自动填答案或自动判分');
  await evaluate('document.querySelector(\'.nav-module[data-module-index="0"]\').click()');
  await waitFor('!document.querySelector(\'.module-pane[data-module-index="0"]\').hidden');
  await evaluate('document.querySelector(\'.module-pane[data-module-index="0"] .module-tab[data-tab="quiz"]\').click()');

  check(await evaluate(`!document.getElementById('mapCanvas') && !document.getElementById('mapNodes') && !document.getElementById('mapViewMap') && !document.getElementById('mapDetail')`), '旧知识地图画布、节点、视图切换和详情抽屉必须删除');
  check(await evaluate(`(() => { const button = document.getElementById('railMap'); const rect = button.getBoundingClientRect(); return button.getAttribute('aria-label') === '学习路径' && button.textContent.includes('学习路径') && rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= window.innerWidth + 1; })()`), '学习路径入口必须在桌面功能栏可见且文案正确');
  check(await evaluate(`document.querySelector('[data-home-action="map"]').textContent.includes('学习路径') && !document.querySelector('[data-home-action="map"]').textContent.includes('知识地图')`), '功能主页入口必须改为学习路径');
  await evaluate(`(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('courseware-quiz', 6);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const result = {
        title: '课程切换测试',
        modules: [{
          title: '测试模块',
          summary: '验证跨课程学习路径跳转',
          source: '测试原文',
          sections: [{
            title: '测试小节',
            source: '测试原文',
            points: [{ text: '测试知识点', detail: '用于验证课程切换的知识点。', formula: '', conditions: [], pitfalls: [], example: '', source: '测试原文', kind: 'fact' }]
          }],
          questions: [{ type: 'choice', question: '测试题目', options: ['A', 'B', 'C', 'D'], answer: 'A', explanation: '测试解析', source: '测试原文', link: { section: 0, point: 0 } }]
        }]
      };
      const record = { id: 'course-switch-record', createdAt: Date.now() + 1000, title: result.title, moduleCount: 1, pointCount: 1, questionCount: 1, srsDeckId: 'course-switch-test', result };
      const transaction = open.result.transaction('records', 'readwrite');
      transaction.objectStore('records').put(record);
      transaction.oncomplete = () => { open.result.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
  }))()`);
  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && !document.getElementById("learningPath").hidden && document.querySelectorAll("#pathStages .path-point").length > 1');
  check(await evaluate('document.getElementById("pathCourse").options.length === 2'), '课程下拉框必须列出当前课件与历史课件');
  await evaluate(`(() => {
    const select = document.getElementById('pathCourse');
    select.value = 'course-switch-test';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('document.getElementById("pathCourseTitle").textContent === "课程切换测试"');
  await pointerClick('#pathStages .path-point .path-primary');
  await waitFor('document.getElementById("knowledgeMap").hidden && document.getElementById("resultTitle").textContent === "课程切换测试"');
  check(await evaluate('document.getElementById("resultTitle").textContent === "课程切换测试"'), '从学习路径进入另一门课程时必须正确切换课件与模块');
  await evaluate('document.querySelector(".demo-load").click()');
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');
  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && document.querySelectorAll("#pathStages .path-point").length > 0');
  check(await evaluate('document.getElementById("pathCourse").options.length === 2'), '重新打开示例后学习路径仍须保留历史课程选项');
  const demoCourseId = await evaluate(`Array.from(document.getElementById('pathCourse').options).find(option => option.textContent.includes('示例：高等数学')).value`);
  await evaluate(`(() => {
    const select = document.getElementById('pathCourse');
    select.value = ${JSON.stringify(demoCourseId)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('document.getElementById("pathCourseTitle").textContent.includes("示例：高等数学")');
  check(await evaluate('document.querySelectorAll("#pathStages .path-stage").length >= 2'), '本地路径必须按课件模块拆分学习阶段');
  check(await evaluate('Array.from(document.querySelectorAll("#pathStages .path-point")).some(card => card.classList.contains("is-pending"))'), '新知识点必须显示未开始黄色状态');
  check(await evaluate('document.querySelectorAll("#pathStages .path-point-prereq").length > 0'), '本地路径必须显示先修知识点');
  check(await evaluate('document.getElementById("pathAiOrganize").textContent.includes("AI 规划学习路径")'), 'AI 规划必须是页面主操作');
  check(await evaluate(`Array.from(document.querySelectorAll('#pathStages .path-point-actions button')).every(button => !button.disabled || button.textContent === '已完成')`), '学习路径中只有已完成的标记按钮允许禁用，其余操作必须可点击');
  const knowledgeOnlyId = await evaluate(`(() => {
    const card = Array.from(document.querySelectorAll('#pathStages .path-point')).find(item => item.querySelector('.path-primary').textContent === '查看知识');
    return card ? card.dataset.pointId : '';
  })()`);
  check(!!knowledgeOnlyId, '无关联题的知识点必须提供可点击的查看知识入口');
  if (knowledgeOnlyId) {
    await pointerClick(`[data-point-id="${knowledgeOnlyId}"] .path-primary`);
    await waitFor(`document.getElementById('knowledgeMap').hidden && document.querySelector('.module-pane:not([hidden]) .module-tab[data-tab="knowledge"].is-active') && document.querySelector('.module-pane:not([hidden]) .point.is-target')`);
    check(await evaluate(`document.querySelector('.module-pane:not([hidden]) .point.is-target') !== null`), '查看知识必须定位到对应知识点，而不是无效按钮');
    await evaluate('document.getElementById("railMap").click()');
    await waitFor(`!document.getElementById('knowledgeMap').hidden && document.querySelector('[data-point-id="${knowledgeOnlyId}"]')`);
    await evaluate(`document.querySelector('[data-point-id="${knowledgeOnlyId}"] .path-complete').click()`);
    await waitFor(`document.querySelector('[data-point-id="${knowledgeOnlyId}"]').classList.contains('is-done')`);
    check(await evaluate(`document.querySelector('[data-point-id="${knowledgeOnlyId}"] .path-complete').disabled`), '标记完成后知识点必须变绿并显示已完成状态');
  }
  await screenshot('01-learning-path-desktop');

  await evaluate(`(() => {
    window.__pathTestKey = document.getElementById('apiKey').value;
    document.getElementById('apiKey').value = '';
    document.getElementById('pathAiOrganize').click();
  })()`);
  await waitFor('document.getElementById("pathStatus").textContent.includes("请先填写")');
  check(await evaluate('!document.getElementById("pathAiOrganize").disabled'), '无 Key 时 AI 按钮必须可点击并给出配置提示，不能呈假死状态');
  await evaluate('document.getElementById("apiKey").value = window.__pathTestKey');

  await evaluate('document.getElementById("pathLocalOrder").click()');
  await waitFor('document.getElementById("pathStatus").textContent.includes("已恢复课件顺序")');
  check(await evaluate('document.querySelectorAll("#pathStages .path-point").length > 1'), '恢复课件顺序后必须保留知识点卡片');

  await evaluate('document.getElementById("pathAiOrganize").click()');
  await waitFor('document.getElementById("pathStatus").textContent.includes("AI 学习路径已保存")');
  const pathRequestContent = requests[requests.length - 1].messages.map(message => message.content).join('\n');
  check(pathRequestContent.includes('"module"') && pathRequestContent.includes('"section"') && pathRequestContent.includes('"formula"'), 'AI 路径请求必须包含标题、公式及课程结构');
  check(!/"detail"|"example"|"pitfalls"|"conditions"/.test(pathRequestContent), 'AI 路径请求不得包含完整讲解、例子、易错点或条件');
  check(!JSON.stringify(requests[requests.length - 1]).includes('path-test-secret'), 'AI 路径请求不得泄露 API Key');
  check(await evaluate(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => { const value = request.result.value; const path = value.learningPaths[document.getElementById('pathCourse').value]; resolve(path.source === 'ai' && path.stages.length >= 2 && path.prerequisites.length > 0 && !value.positions && !value.customEdges); }; }; })`), 'AI 路径与先修关系必须持久化，且不再写入地图布局数据');
  check(await evaluate('document.getElementById("pathAiOrganize").textContent.includes("AI 规划学习路径")'), 'AI 请求完成后主按钮必须恢复');
  const firstAiResponse = pathResponses[0];
  const firstAiRequestCount = requests.length;

  await evaluate('document.getElementById("pathLocalOrder").click()');
  await waitFor('document.getElementById("pathStatus").textContent.includes("AI 规划与对话历史已保留") || document.getElementById("pathStatus").textContent.includes("学习进度与 AI 规划记录都会保留")');
  await waitFor(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => { const value = request.result.value; const courseId = document.getElementById('pathCourse').value; const displayed = value.learningPaths[courseId]; resolve((!displayed || displayed.source !== 'ai') && value.aiPaths[courseId] && value.aiPaths[courseId].source === 'ai' && value.aiHistory[courseId].length === 2); }; }; })`);
  check(await evaluate(`(() => {
    const courseId = document.getElementById('pathCourse').value;
    return new Promise(resolve => {
      const open = indexedDB.open('courseware-quiz', 6);
      open.onsuccess = () => {
        const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state');
        request.onsuccess = () => {
          const value = request.result.value;
          const displayed = value.learningPaths[courseId];
          const retained = (!displayed || displayed.source !== 'ai') && value.aiPaths[courseId] && value.aiPaths[courseId].source === 'ai' && value.aiHistory[courseId].length === 2;
          resolve(retained);
        };
      };
    });
  })()`), '恢复课件顺序只能切换当前显示，不得删除 AI 路径快照和对话历史');
  check(await evaluate('!document.querySelector("#pathStages .path-stage").textContent.includes("测试阶段")'), '恢复课件顺序后必须显示课件原有阶段而不是 AI 阶段');

  await evaluate('document.getElementById("pathAiOrganize").click()');
  await waitFor('document.getElementById("pathStatus").textContent.includes("AI 学习路径已保存")');
  check(requests.length === firstAiRequestCount + 1, '第二次 AI 规划必须恰好发送一次新请求');
  const continuedRequest = requests[requests.length - 1];
  check(continuedRequest.messages.length === 4 && continuedRequest.messages[1].role === 'user' && continuedRequest.messages[2].role === 'assistant' && continuedRequest.messages[2].content === firstAiResponse, '再次 AI 规划必须把上一轮用户请求和助手 JSON 作为文字历史发送');
  check(await evaluate(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => { const value = request.result.value; const courseId = document.getElementById('pathCourse').value; resolve(value.learningPaths[courseId].source === 'ai' && value.aiPaths[courseId].source === 'ai' && value.aiHistory[courseId].length === 4); }; }; })`), '第二次 AI 规划必须同时更新当前路径、AI 快照和四轮文字消息');

  await cdp('Page.navigate', { url: baseUrl + '/index.html?_pathReload=' + Date.now() });
  await waitFor('document.readyState === "complete" && location.search.includes("_pathReload=") && !!document.getElementById("railMap") && !!document.querySelector(".demo-load")');
  await evaluate('document.querySelector(".demo-load").click()');
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');
  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && document.querySelectorAll("#pathStages .path-point").length > 1');
  check(await evaluate('document.getElementById("pathStatus").textContent.includes("AI 已按先修关系")'), '刷新后必须恢复已保存的 AI 学习路径');
  check(await evaluate(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => { const value = request.result.value; const courseId = document.getElementById('pathCourse').value; resolve(value.aiPaths[courseId].source === 'ai' && value.aiHistory[courseId].length === 4 && value.aiHistory[courseId][0].role === 'user'); }; }; })`), '刷新后必须保留独立 AI 快照和可续聊的文字历史');

  const firstPointId = await evaluate('document.querySelector("#pathStages .path-point").dataset.pointId');
  await evaluate('document.querySelector("#pathStages .path-point .path-primary").click()');
  await waitFor('document.getElementById("knowledgeMap").hidden');
  await evaluate(`(() => {
    const wrap = Array.from(document.querySelectorAll('.module-pane:not([hidden]) .question')).find(item => item.querySelector('[data-letter="B"]'));
    wrap.querySelector('[data-letter="B"]').click();
    Array.from(wrap.querySelectorAll('button')).find(button => button.textContent === '对答案').click();
  })()`);
  await waitFor(`document.querySelector('.module-pane:not([hidden]) .question.is-correct')`);
  await evaluate('document.getElementById("railMap").click()');
  await waitFor(`document.querySelector('[data-point-id="${firstPointId}"]')`);
  check(await evaluate(`document.querySelector('[data-point-id="${firstPointId}"]').classList.contains('is-done')`), '关联题答对后知识点必须变绿');
  check(await evaluate('/^[1-9]\\d* \\/ /.test(document.getElementById("pathProgressText").textContent)'), '完成知识点后学习进度必须增加');

  const secondPointId = await evaluate(`Array.from(document.querySelectorAll('#pathStages .path-point')).find(card => card.querySelector('.path-point-title').textContent.includes('左右极限存在且相等')).dataset.pointId`);
  await evaluate(`Array.from(document.querySelectorAll('#pathStages .path-point')).find(card => card.querySelector('.path-point-title').textContent.includes('左右极限存在且相等')).querySelector('.path-primary').click()`);
  await waitFor('document.getElementById("knowledgeMap").hidden');
  await evaluate(`(() => {
    const wrap = Array.from(document.querySelectorAll('.module-pane:not([hidden]) .question')).find(item => item.querySelector('[data-judge]'));
    wrap.querySelector('[data-judge="true"]').click();
    Array.from(wrap.querySelectorAll('button')).find(button => button.textContent === '对答案').click();
  })()`);
  await waitFor(`document.querySelector('.module-pane:not([hidden]) .question.is-wrong')`);
  await evaluate('document.getElementById("railMap").click()');
  await waitFor(`document.querySelector('[data-point-id="${secondPointId}"]')`);
  check(await evaluate(`document.querySelector('[data-point-id="${secondPointId}"]').classList.contains('is-review')`), '关联题答错后知识点必须变红');
  await waitFor(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => resolve(request.result.value.pathProgress[${JSON.stringify(firstPointId)}] === 'done' && request.result.value.pathProgress[${JSON.stringify(secondPointId)}] === 'review'); }; })`);
  check(true, '答题产生的路径状态必须自动写入 IndexedDB');

  await evaluate(`(() => {
    window.__backupBlob = null;
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => { window.__backupBlob = blob; return original(blob); };
    document.getElementById('exportJson').click();
  })()`);
  await waitFor('window.__backupBlob !== null');
  const backup = await evaluate('window.__backupBlob.text().then(JSON.parse)');
  check(backup.version === 5 && backup.knowledgeMap && backup.knowledgeMap.aiPaths && backup.knowledgeMap.aiHistory && !backup.knowledgeMap.positions, 'JSON 备份必须包含 AI 路径快照、文字历史和进度，且不再包含地图布局');
  check(backup.knowledgeMap.pathProgress[firstPointId] === 'done' && backup.knowledgeMap.pathProgress[secondPointId] === 'review', 'JSON 备份必须包含学习路径进度');

  backup.knowledgeMap.aiHistory[demoCourseId] = Array.from({ length: 30 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: '历史边界测试 ' + index }));
  await evaluate(`(() => {
    window.confirm = () => true;
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(backup))}], 'learning-path-backup.json', { type: 'application/json' }));
    const input = document.getElementById('importBackup');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('document.getElementById("dataStatus").textContent.includes("已恢复")');
  check(await evaluate(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => resolve(request.result.value.pathProgress[${JSON.stringify(firstPointId)}] === 'done' && request.result.value.pathProgress[${JSON.stringify(secondPointId)}] === 'review'); }; })`), '导入备份后必须恢复学习路径进度');
  check(await evaluate(`new Promise(resolve => { const open = indexedDB.open('courseware-quiz', 6); open.onsuccess = () => { const request = open.result.transaction('knowledgeMap', 'readonly').objectStore('knowledgeMap').get('state'); request.onsuccess = () => { const messages = request.result.value.aiHistory[${JSON.stringify(demoCourseId)}] || []; resolve(messages.length === 12 && messages[0].role === 'user' && messages[1].role === 'assistant'); }; }; })`), '导入过长的 AI 规划历史必须限制为 12 条且保持用户、助手交替');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate('window.dispatchEvent(new Event("resize")); if (document.body.classList.contains("import-open")) document.getElementById("importClose").click()');
  await evaluate('document.getElementById("railMap").click()');
  await waitFor('!document.getElementById("knowledgeMap").hidden && document.querySelectorAll("#pathStages .path-point").length > 1');
  check(await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), '移动端学习路径不得横向溢出');
  check(await evaluate(`(() => { const button = document.getElementById('railMap'); const rect = button.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= window.innerWidth + 1; })()`), '移动端学习路径入口必须可见');
  check(await evaluate('getComputedStyle(document.querySelector(".path-points")).gridTemplateColumns.split(" ").length === 1'), '移动端知识点卡片必须为单列');
  check(await evaluate(`(() => { const button = document.getElementById('pathAiOrganize').getBoundingClientRect(); return button.width > 200 && button.left >= 0 && button.right <= window.innerWidth + 1; })()`), '移动端 AI 规划按钮必须完整可见');
  await screenshot('02-learning-path-mobile');

  const mobileLastId = await evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('#pathStages .path-point'));
    return cards.length ? cards[cards.length - 1].dataset.pointId : '';
  })()`);
  check(!!mobileLastId, '移动端必须保留完整学习路径卡片');
  if (mobileLastId) {
    await pointerClick(`[data-point-id="${mobileLastId}"] .path-primary`);
    await waitFor('document.getElementById("knowledgeMap").hidden');
    await evaluate('document.getElementById("railMap").click()');
    await waitFor(`!document.getElementById('knowledgeMap').hidden && document.querySelector('[data-point-id="${mobileLastId}"]')`);
    await evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    check(await evaluate(`(() => {
      const card = document.querySelector('#pathStages .path-point:last-child').getBoundingClientRect();
      const dock = document.getElementById('learningDock').getBoundingClientRect();
      return dock.top - card.bottom >= 8;
    })()`), '移动端底部学习坞不得遮住最后一个知识点及其操作按钮');
    await screenshot('03-learning-path-mobile-bottom');
  }

  if (failures.length || exceptions.length) process.exitCode = 1;
}

run().catch(error => {
  failures.push(error.stack || error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (ws) ws.close();
  if (targetId) await fetch('http://127.0.0.1:9222/json/close/' + targetId).catch(() => {});
  if (staticServer) await new Promise(resolve => staticServer.close(resolve));
  if (mockServer) await new Promise(resolve => mockServer.close(resolve));
  console.log(JSON.stringify({ failures, exceptions, consoleErrors, requestCount: requests.length, pathResponseCount: pathResponses.length, screenshots: outputDir }, null, 2));
});
