const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const rules = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
const special = '\\^$+.()|{}[]';

function toRegExp(pattern) {
  let source = '';
  for (const char of pattern) {
    if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (special.includes(char)) source += '\\' + char;
    else source += char;
  }
  return new RegExp('^' + source + '$');
}

const parsed = rules.map(rule => ({ dirOnly: rule.endsWith('/'), re: toRegExp(rule.replace(/\/$/, '')) }));

function ignored(rel) {
  const parts = rel.split('/');
  return parsed.some(({ dirOnly, re }) => {
    const limit = dirOnly ? parts.length - 1 : parts.length;
    for (let i = 1; i <= limit; i++) if (re.test(parts.slice(0, i).join('/'))) return true;
    return false;
  });
}

let files = 0;
let bytes = 0;
const big = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (ignored(rel)) continue;
    if (entry.isDirectory()) walk(full);
    else {
      const size = fs.statSync(full).size;
      files++;
      bytes += size;
      if (size > 1048576) big.push([size, rel]);
    }
  }
})(root);

console.log('提交文件数:', files, ' 总体积:', (bytes / 1048576).toFixed(1) + 'MB');
console.log('超过 1MB 的文件:');
big.sort((a, b) => b[0] - a[0]).slice(0, 10).forEach(([size, rel]) => console.log(' ', (size / 1048576).toFixed(1) + 'MB', rel));
