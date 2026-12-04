const fs = require('fs');
const file = require('path').join(__dirname, '..', 'index.html');
let html = fs.readFileSync(file, 'utf8');
function removeBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Missing range ' + startMarker);
  html = html.slice(0, start) + html.slice(end);
}
removeBetween('  function selectKnowledgeMapNode(id) {', '  const PATH_STATUS_LABEL =');
const duplicateStart = html.indexOf('  async function showLearningPath(shouldScroll) {');
const duplicateEnd = html.indexOf('  async function showLearningPath(shouldScroll) {', duplicateStart + 1);
if (duplicateStart < 0 || duplicateEnd < 0) throw new Error('Duplicate show function not found');
html = html.slice(0, duplicateStart) + html.slice(duplicateEnd);
fs.writeFileSync(file, html);
console.log('Removed leftover map renderers and duplicate view function');
