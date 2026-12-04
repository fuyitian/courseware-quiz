const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const url = process.argv[2] || 'https://courseware-quiz-m9wg1y2b0x9.qoder.zone';
const intervalMs = 10 * 60 * 1000;
const durationMs = 2 * 60 * 60 * 1000;
const deadline = Date.now() + durationMs;
let round = 0;

function log(message) {
  process.stdout.write(new Date().toISOString() + ' ' + message + '\n');
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function execute(command, args, timeout = 120000) {
  return run(command, args, { cwd: root, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
}

async function checkOnce() {
  round += 1;
  log('SELF_CHECK_START round=' + round + ' url=' + url);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), cache: 'no-store' });
  if (!response.ok) throw new Error('Site returned HTTP ' + response.status);
  const html = await response.text();
  if (!html.includes('课件拆解自测器')) throw new Error('Live page content does not match the application');
  const result = await execute(process.execPath, [path.join(__dirname, 'c_layout_smoke.js'), url, path.join(__dirname, 'self-check-shots')]);
  const report = JSON.parse(result.stdout.trim());
  if (report.failures.length || report.exceptions.length || report.consoleErrors.length) {
    throw new Error(JSON.stringify(report));
  }
  log('SELF_CHECK_PASS round=' + round + ' failures=0 exceptions=0 consoleErrors=0');
}

(async () => {
  log('SELF_CHECK_WATCH_START durationMinutes=120 intervalMinutes=10');
  while (Date.now() < deadline) {
    await checkOnce();
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    log('SELF_CHECK_WAIT minutes=' + Math.min(10, remaining / 60000).toFixed(1));
    await delay(Math.min(intervalMs, remaining));
  }
  await checkOnce();
  await execute(process.execPath, [path.join(__dirname, 'check_html.js')]);
  log('SELF_CHECK_ALL_PASS rounds=' + round + ' durationMinutes=120');
  await execute('shutdown.exe', ['/s', '/t', '60', '/c', 'Courseware quiz: two-hour self-check passed. Shutting down in 60 seconds.']);
  log('SHUTDOWN_SCHEDULED delaySeconds=60');
})().catch(async error => {
  log('SELF_CHECK_FAILED round=' + round + ' message=' + String(error.message || error));
  try {
    await execute('shutdown.exe', ['/a']);
    log('SHUTDOWN_CANCELLED');
  } catch (_) {}
  process.exitCode = 1;
});
