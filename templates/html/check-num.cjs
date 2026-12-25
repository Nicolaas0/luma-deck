// usage: node check-num.cjs  - runs the num() line from template.html on sample cells and checks the results
const fs = require('fs'), path = require('path');
const line = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8').split('\n').find((l) => /^\s*const num = /.test(l));
if (!line) { console.log('FAIL: num() not found in template.html'); process.exit(1); }
const make = (lang) => new Function('lang', line + '\nreturn num;')(lang);
const cell = (text, value) => ({ textContent: text, dataset: value == null ? {} : { value } });
const cases = [
  ['id', '1.234.000', 1234000], ['id', 'Rp 1.234', 1234], ['id', '1.234,56', 1234.56], ['id', '0,125', 0.125],
  ['id', '1,234', 1.234], ['id', '−5', -5], ['id', '12,5%', 12.5], ['id', '-', null], ['id', 'belum diketahui', null],
  ['id', 'satu juta', 1234000, '1234000'],          // data-value wins over the text
  ['en', '1,234', 1234], ['en', '12.5', 12.5], ['en', '1,234.5', 1234.5], ['en', '-3', -3], // other langs: old behaviour
];
let bad = 0;
for (const [lang, text, want, value] of cases) {
  const got = make(lang)(cell(text, value));
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? 'ok  ' : 'FAIL') + ' lang=' + lang + ' ' + JSON.stringify(text) + (value ? ' data-value=' + value : '') + ' -> ' + got + (ok ? '' : ' (want ' + want + ')'));
}
console.log(bad ? 'FAIL: ' + bad + ' case(s)' : 'OK: all ' + cases.length + ' cases');
process.exit(bad ? 1 : 0);
