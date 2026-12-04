const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(__dirname, 'pdf-preview-shots');
const failures = [];
const exceptions = [];
const consoleErrors = [];
const requests = [];
const pending = new Map();
let seq = 0;
let ws;
let targetId;
let server;
let baseUrl;
let mockUrl;

function check(condition, message) {
  if (!condition) failures.push(message);
}

function makePdf() {
  const escape = text => text.replace(/([\\()])/g, '\\$1');
  const streams = [1, 2].map(page => {
    const text = page === 1
      ? 'BT /F1 22 Tf 72 740 Td (Original PDF page one - calculus) Tj 0 -36 Td (This is a real rendered PDF page.) Tj ET'
      : 'BT /F1 22 Tf 72 740 Td (Original PDF page two - exercises) Tj 0 -36 Td (Continuity requires equal one-sided limits.) Tj ET';
    return `BT /F1 22 Tf 72 740 Td (${escape(page === 1 ? 'Original PDF page one - calculus' : 'Original PDF page two - exercises')}) Tj 0 -36 Td (${escape(page === 1 ? 'This is a real rendered PDF page.' : 'Continuity requires equal one-sided limits.')}) Tj ET`;
  });
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(streams[0])} >>\nstream\n${streams[0]}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    `<< /Length ${Buffer.byteLength(streams[1])} >>\nstream\n${streams[1]}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => { body += String(offset).padStart(10, '0') + ' 00000 n \n'; });
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const fixture = {
  title: '真实 PDF 页面预览测试',
  modules: [{
    title: '函数连续性',
    summary: '使用两页真实 PDF 检查原始页面渲染与恢复。',
    source: 'Original PDF calculus lecture',
    sections: [{
      title: '连续性的定义',
      source: 'Continuity requires equal one-sided limits.',
      points: [{
        text: '函数连续需要左右极限与函数值一致',
        detail: '在分界点分别检查左右极限以及函数值。',
        example: '两侧极限都是 0，且函数值也是 0。',
        source: 'Continuity requires equal one-sided limits.',
        kind: 'condition'
      }],
      questions: [{
        type: 'choice',
        question: '函数在一点连续的必要条件是什么？',
        options: ['左右极限相等', '左右导数相等', '函数值为零', '函数单调递增'],
        answer: 'A',
        explanation: '连续要求左右极限存在、相等并等于函数值。',
        source: 'Continuity requires equal one-sided limits.',
        link: { section: 1, point: 1 }
      }]
    }]
  }]
};

function startServer() {
  const types = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.json': 'application/json;charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.bcmap': 'application/octet-stream' };
  server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS'
      }).end();
      return;
    }
    if (req.method === 'POST' && req.url.startsWith('/chat/completions')) {
      let raw = '';
      req.on('data', chunk => { raw += chunk; });
      req.on('end', () => {
        requests.push(JSON.parse(raw));
        const content = JSON.stringify(fixture);
        res.writeHead(200, { 'Content-Type': 'text/event-stream;charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      });
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, baseUrl).pathname);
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
    const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 30000);
    ws.send(JSON.stringify({ id, method, params }), error => { if (error) { clearTimeout(timer); reject(error); } });
    pending.set(id, { resolve, reject, timer });
  });
}

async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(((result.exceptionDetails.exception || {}).description || result.exceptionDetails.text) + '; URL=' + await evaluate('location.href'));
  return result.result.value;
}

async function waitFor(expression, timeout = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(expression)) return;
    } catch (error) {
      if (!/Cannot read properties of null/.test(error.message)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const state = await evaluate(`({ error: document.getElementById('errorText')?.textContent, status: document.getElementById('status')?.textContent || document.getElementById('appStatus')?.textContent, files: document.getElementById('fileList')?.textContent, generateDisabled: document.getElementById('generate')?.disabled, base: document.getElementById('apiBaseUrl')?.value, model: document.getElementById('modelName')?.value, provider: document.getElementById('apiProvider')?.value, rich: document.getElementById('richLayout')?.checked })`);
  throw new Error('Timed out waiting for: ' + expression + '; state=' + JSON.stringify(state));
}

async function screenshot(name) {
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputDir, name + '.png'), Buffer.from(shot.data, 'base64'));
}

async function openPage() {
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
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__lastBackup = ''; window.__pdfMockRequests = []; window.confirm = () => true;
    const createBackupUrl = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob.type.includes('application/json')) blob.text().then(text => { window.__lastBackup = text; });
      return createBackupUrl(blob);
    };
    if (location.protocol === 'https:') {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === ${JSON.stringify(mockUrl)} + '/chat/completions') {
          window.__pdfMockRequests.push(JSON.parse(init.body));
          const content = JSON.stringify(${JSON.stringify(fixture)});
          return Promise.resolve(new Response('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] }) + '\\n\\n', { status: 200, headers: { 'Content-Type': 'text/event-stream;charset=utf-8' } }));
        }
        return nativeFetch(input, init);
      };
    }` });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_pdfPreview=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("generate")');
  await cdp('Storage.clearDataForOrigin', { origin: baseUrl, storageTypes: 'indexeddb,local_storage,cache_storage' });
  await evaluate('localStorage.clear()');
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_pdfReset=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("apiProvider") && !!document.getElementById("generate")');
  await evaluate(`(() => {
    const provider = document.getElementById('apiProvider');
    provider.value = 'deepseek';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('apiBaseUrl').value = ${JSON.stringify(mockUrl)};
    document.getElementById('modelName').value = 'pdf-preview-test-model';
    document.getElementById('apiKey').value = 'test-only-not-a-real-key';
    document.getElementById('deepMode').checked = false;
    document.getElementById('richLayout').checked = false;
  })()`);
  await new Promise(resolve => setTimeout(resolve, 250));
  await evaluate('document.getElementById("apiKey").value = "test-only-not-a-real-key"; document.getElementById("apiKey").dispatchEvent(new Event("input", { bubbles: true }))');
  const pdf = makePdf();
  await evaluate(`(() => {
    const input = document.getElementById('fileInput');
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(pdf.toString('base64'))}), char => char.charCodeAt(0))], 'calculus-original.pdf', { type: 'application/pdf' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('document.getElementById("fileList").textContent.includes("calculus-original.pdf")');
  await evaluate('document.getElementById("generate").click()');
  await waitFor('document.body.classList.contains("has-result") && !document.getElementById("resultSection").hidden');
  if (process.env.QA_BASE_URL) requests.push(...await evaluate('window.__pdfMockRequests'));
  check(requests.length === 1, '真实 PDF 导入应只发送一次课件拆解请求');
  check(await evaluate('JSON.stringify(' + JSON.stringify(requests[0]) + ').includes("Original PDF page one")'), 'AI 文字请求应包含本地 PDF 提取文字');
  check(await evaluate('!JSON.stringify(' + JSON.stringify(requests[0]) + ').includes("image_url") && !JSON.stringify(' + JSON.stringify(requests[0]) + ').includes("data:application/pdf")'), 'PDF 二进制或图片内容不得进入 AI 请求');
  await evaluate('document.getElementById("dockSource").click()');
  await waitFor('!document.getElementById("sourceView").hidden && !!document.querySelector(".source-pdf-canvas")');
  await waitFor('document.querySelector(".source-pdf-canvas").width > 500 && document.querySelector(".source-note").textContent.includes("第 1 / 2 页")');
  check(await evaluate(`(() => {
    const canvas = document.querySelector('.source-pdf-canvas');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let index = 0; index < pixels.length; index += 400) if (pixels[index] < 100) dark += 1;
    const details = document.querySelector('.source-text-details');
    return canvas.width > 500 && canvas.height > 600 && dark > 10 && !!details && !details.open && details.querySelector('pre').textContent.includes('Original PDF page one');
  })()`), '原始 PDF 必须绘制真实非空页面，提取文字仅放在折叠区域');
  await screenshot('pdf-page-one');
  const initialWidth = await evaluate('document.querySelector(".source-pdf-canvas").width');
  await evaluate('Array.from(document.querySelectorAll(".source-pdf-button")).find(button => button.textContent === "+").click()');
  await waitFor('Array.from(document.querySelectorAll(".source-pdf-page-label")).find(label => label.textContent === "125%") && document.querySelector(".source-note").textContent.includes("第 1 / 2 页")');
  check(await evaluate('document.querySelector(".source-pdf-canvas").width') > initialWidth, 'PDF 放大必须改变实际画布尺寸');
  await waitFor('Array.from(document.querySelectorAll(".source-pdf-button")).find(button => button.textContent === "下一页").disabled === false');
  await evaluate('Array.from(document.querySelectorAll(".source-pdf-button")).find(button => button.textContent === "下一页").click()');
  await waitFor('document.querySelector(".source-note").textContent.includes("第 2 / 2 页")');
  check(await evaluate('document.querySelector(".source-pdf-page-input").value') === '2', 'PDF 下一页必须更新页码');
  await waitFor('document.querySelector(".source-pdf-page-input").disabled === false');
  await evaluate('document.querySelector(".source-pdf-page-input").value = "1"; document.querySelector(".source-pdf-page-input").dispatchEvent(new Event("change", { bubbles: true }))');
  await waitFor('document.querySelector(".source-note").textContent.includes("第 1 / 2 页")');
  check(await evaluate(`(() => {
    const link = Array.from(document.querySelectorAll('.source-pdf-button')).find(button => button.textContent === '下载原文件');
    return link.tagName === 'A' && link.download === 'calculus-original.pdf' && link.href.startsWith('blob:');
  })()`), 'PDF 下载链接必须指向原始二进制');

  const recordId = await evaluate('new Promise((resolve, reject) => { const request = indexedDB.open("courseware-quiz", 6); request.onsuccess = () => { const db = request.result; const read = db.transaction("records").objectStore("records").getAll(); read.onsuccess = () => { db.close(); resolve(read.result[0].id); }; read.onerror = () => reject(read.error); }; request.onerror = () => reject(request.error); })');
  check(await evaluate(`(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('courseware-quiz', 6);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['records', 'sourceFiles'], 'readonly');
      const record = tx.objectStore('records').get(${JSON.stringify(recordId)});
      const assets = tx.objectStore('sourceFiles').getAll();
      tx.oncomplete = () => {
        const source = record.result.source.files[0];
        db.close();
        resolve({ hasAssetId: !!source.pdfAssetId, hasData: source.pdfData instanceof ArrayBuffer, assets: assets.result.length, isBuffer: assets.result[0].data instanceof ArrayBuffer, size: assets.result[0].data.byteLength });
      };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  }))()`).then(value => value.hasAssetId && !value.hasData && value.assets === 1 && value.isBuffer && value.size > 500), 'records 只能保存 PDF 元数据，sourceFiles 必须单独保存 ArrayBuffer');

  await cdp('Page.navigate', { url: baseUrl + '/index.html?_pdfReload=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.querySelector(".history-open")');
  await evaluate('document.querySelector(".history-open").click()');
  await waitFor('document.body.classList.contains("has-result")');
  await evaluate('document.getElementById("dockSource").click()');
  await waitFor('!document.getElementById("sourceView").hidden && document.querySelector(".source-pdf-canvas").width > 500 && document.querySelector(".source-note").textContent.includes("第 1 / 2 页")');
  check(true, '刷新并恢复历史后必须从 IndexedDB 重新渲染原始 PDF 页面');
  await screenshot('pdf-restored');

  await evaluate('document.getElementById("exportJson").click()');
  await waitFor('window.__lastBackup.length > 100');
  check(await evaluate(`(() => {
    const backup = JSON.parse(window.__lastBackup);
    const source = backup.history[0].source.files[0];
    return !!source.pdfAssetId && !(source.pdfData instanceof ArrayBuffer) && !window.__lastBackup.includes('"pdfData":[') && !window.__lastBackup.includes('data:application/pdf');
  })()`), 'JSON 备份必须保留 PDF 元数据引用且不得包含 PDF 二进制');

  await evaluate(`(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('courseware-quiz', 6);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('sourceFiles', 'readwrite');
      tx.objectStore('sourceFiles').clear();
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  }))()`);
  await evaluate('document.getElementById("dockKnowledge").click()');
  await evaluate('document.getElementById("dockSource").click()');
  await waitFor('document.querySelector(".source-pdf-block .source-note:last-child").textContent.includes("没有可读取的 PDF 原始文件")');
  check(await evaluate('!document.querySelector(".source-pdf-canvas")'), 'PDF 资产缺失时必须明确报错，不得伪装成文字预览');

  await evaluate('document.querySelector("[data-home-action=\\"history\\"]").click()');
  await waitFor('!document.getElementById("qaHistoryDialog").hidden && !!document.querySelector(".history-delete")');
  await evaluate('document.querySelector(".history-delete").click()');
  await waitFor('document.querySelectorAll(".history-delete").length === 0');
  check(await evaluate(`(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('courseware-quiz', 6);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['records', 'sourceFiles'], 'readonly');
      const records = tx.objectStore('records').getAll();
      const assets = tx.objectStore('sourceFiles').getAll();
      tx.oncomplete = () => { const value = records.result.length === 0 && assets.result.length === 0; db.close(); resolve(value); };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  }))()`), '删除历史必须同时删除 records 与 sourceFiles 资产');
}

async function run() {
  fs.mkdirSync(outputDir, { recursive: true });
  await startServer();
  mockUrl = 'http://127.0.0.1:' + server.address().port;
  baseUrl = process.env.QA_BASE_URL ? process.env.QA_BASE_URL.replace(/\/$/, '') : mockUrl;
  await openPage();
  if (failures.length || exceptions.length || consoleErrors.length) process.exitCode = 1;
}

run().catch(error => {
  failures.push(error.stack || error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (ws) ws.close();
  if (targetId) {
    try { await fetch('http://127.0.0.1:9222/json/close/' + targetId); } catch (error) { /* Best-effort cleanup. */ }
  }
  if (server) await new Promise(resolve => server.close(resolve));
  console.log(JSON.stringify({ failures, exceptions, consoleErrors, requestCount: requests.length }, null, 2));
});
