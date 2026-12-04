const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(__dirname, 'lookup-shots');
const failures = [];
const exceptions = [];
const consoleErrors = [];
const dictionaryRequests = [];
const pending = new Map();
let seq = 0;
let ws;
let targetId;
let staticServer;
let baseUrl;

function check(condition, message) {
  if (!condition) failures.push(message);
}

function startStaticServer() {
  const types = {
    '.html': 'text/html;charset=utf-8',
    '.json': 'application/json;charset=utf-8',
    '.js': 'text/javascript;charset=utf-8',
    '.css': 'text/css;charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2'
  };
  staticServer = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, baseUrl || 'http://127.0.0.1').pathname);
    if (pathname === '/assets/dict/ecdict-50k.json') dictionaryRequests.push(pathname);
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

async function cdp(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 30000);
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

async function waitFor(expression, timeout = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for: ' + expression);
}

async function screenshot(name) {
  const size = await evaluate('({ width: innerWidth, height: innerHeight })');
  const result = await cdp('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 }
  });
  fs.writeFileSync(path.join(outputDir, name + '.png'), Buffer.from(result.data, 'base64'));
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
  await cdp('Network.enable');
}

async function query(word) {
  await evaluate(`(() => {
    const input = document.getElementById('lookupInput');
    input.value = ${JSON.stringify(word)};
    document.getElementById('lookupForm').requestSubmit();
  })()`);
}

async function run() {
  fs.mkdirSync(outputDir, { recursive: true });
  await startStaticServer();
  baseUrl = 'http://127.0.0.1:' + staticServer.address().port;
  await openTarget();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: baseUrl + '/index.html?_lookup=' + Date.now() });
  await waitFor('document.readyState === "complete" && !!document.getElementById("lookupForm")');

  check(await evaluate(`[
    'vocabNav', 'vocabView', 'dictPopover', 'aiFab', 'workspaceTabVocab', 'navReplacement'
  ].every(id => !document.getElementById(id))`), 'Removed vocabulary and floating-AI controls must stay absent');
  check(dictionaryRequests.length === 0, 'Dictionary must not load before the first query');
  await evaluate(`(() => {
    if (getComputedStyle(document.getElementById('rightWorkspace')).display === 'none') document.getElementById('workspaceToggle').click();
  })()`);
  await waitFor('getComputedStyle(document.getElementById("rightWorkspace")).display === "flex"');
  await evaluate('document.getElementById("workspaceTabLookup").click()');
  await waitFor('!document.getElementById("workspacePanelLookup").hidden');
  check(await evaluate('document.activeElement.id === "lookupInput"'), 'Lookup tab must focus its word input');
  check(await evaluate(`(() => {
    const workspace = document.getElementById('rightWorkspace').getBoundingClientRect();
    const card = document.querySelector('#workspacePanelLookup .card').getBoundingClientRect();
    return !document.getElementById('workspaceResizeHandle') &&
      !document.querySelector('.workspace-resize-handle') &&
      workspace.width === 420 &&
      card.left > workspace.left &&
      card.right < workspace.right;
  })()`), 'Lookup card must use the fixed workspace width without a resize line');
  check(dictionaryRequests.length === 0, 'Opening lookup must keep the dictionary lazy-loaded');

  await query('  STUDY  ');
  await waitFor('!document.getElementById("lookupResult").hidden && document.getElementById("lookupResult").dataset.word === "study"');
  const study = await evaluate(`(() => {
    const result = document.getElementById('lookupResult');
    return {
      word: result.dataset.word,
      phonetic: result.querySelector('.lookup-phonetic')?.textContent || '',
      badges: result.querySelector('.lookup-badges')?.textContent || '',
      translation: result.querySelector('.lookup-translation')?.textContent || '',
      definition: result.querySelector('.lookup-definition')?.textContent || '',
      forms: result.querySelector('.lookup-forms')?.textContent || '',
      source: result.querySelector('.lookup-source')?.textContent || '',
      unsafeNodes: result.querySelectorAll('script,img,iframe,object').length,
      selected: document.getElementById('workspaceTabLookup').getAttribute('aria-selected')
    };
  })()`);
  check(study.word === 'study' && study.phonetic.length > 2, 'Common-word lookup must return the word and phonetic');
  check(/学习/.test(study.translation) && /applying the mind/i.test(study.definition), 'Lookup must show Chinese meaning and concrete English definitions');
  check(/名词/.test(study.badges) && /动词/.test(study.badges), 'Lookup must show derived parts of speech');
  check(/studied/.test(study.forms) && /studying/.test(study.forms), 'Lookup must show common word forms');
  check(/50,000/.test(study.source) && study.unsafeNodes === 0, 'Lookup must identify the local dictionary and render text safely');
  check(study.selected === 'true', 'Lookup tab must expose its selected state');
  check(dictionaryRequests.length === 1, 'First query must request the local dictionary exactly once');
  await screenshot('01-desktop-study');

  await evaluate('document.querySelector(".lookup-save").click()');
  await waitFor('document.querySelector(".lookup-save").textContent.includes("已在单词本")');
  check(await evaluate(`JSON.parse(localStorage.getItem('courseware-quiz.wordbook.v1') || '[]').some(row => row.word === 'study')`), 'Lookup result must save the base word to the local wordbook');
  await evaluate('document.querySelector(\'[data-quick-tool="wordbook"]\').click()');
  await waitFor('document.getElementById("wordbookDialog").open');
  check(await evaluate('document.getElementById("wordbookList").textContent.includes("学习") && document.getElementById("wordbookList").textContent.toLowerCase().includes("applying the mind")'), 'Wordbook must show saved meanings and English definitions');
  await screenshot('02-desktop-wordbook');
  await evaluate(`(() => { const input = document.getElementById('wordbookSearch'); input.value = 'applying'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check(await evaluate('document.getElementById("wordbookCount").textContent === "1 个单词"'), 'Wordbook search must match English definitions');
  await evaluate('window.confirm = () => true; document.querySelector("[data-wordbook-remove]").click()');
  await waitFor('document.getElementById("wordbookList").children.length === 0');
  check(await evaluate(`JSON.parse(localStorage.getItem('courseware-quiz.wordbook.v1') || '[]').length === 0`), 'Wordbook delete must remove the saved word');
  await evaluate('document.getElementById("wordbookClose").click()');
  check(await evaluate('document.querySelector(".lookup-save").textContent === "加入单词本"'), 'Lookup save state must update after deletion from the wordbook');
  await evaluate(`(() => {
    if (getComputedStyle(document.getElementById('rightWorkspace')).display === 'none') document.getElementById('workspaceToggle').click();
  })()`);
  await waitFor('getComputedStyle(document.getElementById("rightWorkspace")).display === "flex"');
  await new Promise(resolve => setTimeout(resolve, 400));
  await evaluate('document.querySelector(".lookup-save").click()');
  await waitFor('document.querySelector(".lookup-save").textContent.includes("已在单词本")');

  await evaluate('document.querySelector(\'[data-lookup-word="algorithm"]\').click()');
  await waitFor('document.getElementById("lookupResult").dataset.word === "algorithm"');
  check(/算法/.test(await evaluate('document.getElementById("lookupResult").textContent')), 'Example button must query its word');
  check(dictionaryRequests.length === 1, 'Second query must reuse the in-memory dictionary');

  await query('studies');
  await waitFor('document.getElementById("lookupResult").dataset.word === "study"');
  check(await evaluate('document.getElementById("lookupStatus").textContent.includes("已找到") && document.getElementById("lookupResult").textContent.includes("已匹配原词")'), 'Inflected input must resolve to its base word and explain the match');

  await query('hello world');
  check(await evaluate('document.getElementById("lookupResult").hidden && document.getElementById("lookupStatus").classList.contains("is-error")'), 'Sentence input must be rejected without a result');
  check(dictionaryRequests.length === 1, 'Invalid input must not fetch the dictionary again');

  await query('zzzznotaword');
  await waitFor('document.getElementById("lookupStatus").textContent.includes("暂未收录")');
  check(await evaluate('document.getElementById("lookupResult").hidden'), 'Unknown word must show an honest not-found state');

  await query('make');
  await waitFor('document.getElementById("lookupResult").dataset.word === "make"');
  check(/made/.test(await evaluate('document.getElementById("lookupResult").textContent')), 'Irregular forms must be available from the base entry');
  await evaluate('document.getElementById("workspaceTabLookup").focus()');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  check(await evaluate('document.getElementById("workspaceTabQa").getAttribute("aria-selected") === "true"'), 'Arrow keys must navigate between workspace tabs');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  check(await evaluate('document.getElementById("workspaceTabLookup").getAttribute("aria-selected") === "true"'), 'End key must select the final lookup tab');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate('document.getElementById("workspaceTabLookup").click()');
  await waitFor('!document.getElementById("workspacePanelLookup").hidden');
  await evaluate('document.getElementById("rightWorkspace").scrollTop = 0');
  const mobile = await evaluate(`(() => {
    const drawer = document.getElementById('rightWorkspace').getBoundingClientRect();
    const tabs = Array.from(document.querySelectorAll('[data-workspace-tab]')).map(button => {
      const rect = button.getBoundingClientRect();
      return { name: button.dataset.workspaceTab, width: rect.width, scrollWidth: button.scrollWidth };
    });
    return {
      viewport: innerWidth,
      scrollX,
      visualWidth: visualViewport.width,
      drawerWidth: drawer.width,
      workspaceWidth: document.querySelector('.workspace-tabs').getBoundingClientRect().width,
      cardWidth: document.querySelector('#workspacePanelLookup .card').getBoundingClientRect().width,
      drawerDisplay: getComputedStyle(document.getElementById('rightWorkspace')).display,
      drawerPosition: getComputedStyle(document.getElementById('rightWorkspace')).position,
      left: drawer.left,
      right: drawer.right,
      noPageOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
      tabs
    };
  })()`);
  check(mobile.left >= 0 && mobile.right <= mobile.viewport + 1 && mobile.noPageOverflow, 'Mobile lookup drawer must fit the viewport');
  check(mobile.tabs.every(tab => tab.width >= 48 && tab.scrollWidth <= tab.width + 1), 'All four mobile workspace tabs must remain readable');
  await screenshot('02-mobile-lookup');

  check(exceptions.length === 0, 'Runtime exceptions: ' + exceptions.join(' | '));
  const relevantConsoleErrors = consoleErrors.filter(message => !/favicon|ERR_FILE_NOT_FOUND/.test(message));
  check(relevantConsoleErrors.length === 0, 'Console errors: ' + relevantConsoleErrors.join(' | '));
  console.log(JSON.stringify({
    url: baseUrl,
    dictionaryRequests: dictionaryRequests.length,
    study,
    mobile,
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
  if (failures.length) process.exitCode = 1;
});
