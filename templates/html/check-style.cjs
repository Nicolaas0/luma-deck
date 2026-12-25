// usage: node check-style.cjs  - the <style> blocks (and the zoom dialog + script) of template.html and guide.html must be byte-identical
const fs = require('fs'), path = require('path');
const block = (f) => (fs.readFileSync(path.join(__dirname, f), 'utf8').match(/<style>[\s\S]*?<\/style>/g) || []);
const a = block('template.html'), b = block('guide.html');
if (a.length !== 1 || b.length !== 1) { console.log('FAIL: expected one <style> block each, got', a.length, b.length); process.exit(1); }
if (a[0] !== b[0]) { const i = [...a[0]].findIndex((c, k) => c !== b[0][k]); console.log('FAIL: style blocks differ at char', i, JSON.stringify(a[0].slice(i, i + 60))); process.exit(1); }
console.log('OK: style blocks identical (' + a[0].length + ' chars)');
const zoom = (f) => (fs.readFileSync(path.join(__dirname, f), 'utf8').match(/<dialog class="lightbox"[\s\S]*?<\/script>/) || [''])[0];
if (!zoom('template.html') || zoom('template.html') !== zoom('guide.html')) { console.log('FAIL: zoom dialog + script missing or different'); process.exit(1); }
console.log('OK: zoom dialog + script identical');
