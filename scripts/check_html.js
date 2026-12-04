const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const file = path.join(root, process.argv[2] || 'index.html');
const html = fs.readFileSync(file, 'utf8');
const scripts = Array.from(html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi))
  .map((match) => match[1])
  .filter((source) => source.trim());
scripts.forEach((source, index) => {
  new Function(source);
  console.log(`inline script ${index + 1}: syntax OK (${source.length} chars)`);
});

const idCounts = new Map();
for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
  idCounts.set(match[1], (idCounts.get(match[1]) || 0) + 1);
}
const duplicates = Array.from(idCounts.entries()).filter(([, count]) => count > 1).map(([id]) => id);
for (const match of html.matchAll(/\.id\s*=\s*['"]([^'"]+)['"]/g)) {
  if (!idCounts.has(match[1])) idCounts.set(match[1], 0);
}
const refs = Array.from(html.matchAll(/document\.getElementById\('([^']+)'\)/g)).map((match) => match[1]);
const missing = Array.from(new Set(refs.filter((id) => !idCounts.has(id))));
console.log(`DOM IDs: ${idCounts.size}; static references: ${refs.length}`);
if (duplicates.length) console.error('Duplicate IDs:', duplicates);
if (missing.length) console.error('Missing referenced IDs:', missing);
if (duplicates.length || missing.length) process.exit(1);

const localAssets = Array.from(html.matchAll(/(?:src|href)="((?:vendor|assets)\/[^"?#]+)"/g)).map((match) => match[1]);
const absentAssets = Array.from(new Set(localAssets.filter((asset) => !fs.existsSync(path.join(root, asset)))));
if (absentAssets.length) console.error('Missing local assets:', absentAssets);
if (absentAssets.length) process.exit(1);
console.log(`Local asset references: ${localAssets.length}; all present`);
