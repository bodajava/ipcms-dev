// Rendering helpers for the training manual
const fs = require('fs');
const path = require('path');
const IMG = path.join(__dirname, '..', 'images') + '/';
let figN = 0;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// light inline markup: **bold**, `code`  (input is trusted, so no escaping of <b>)
const inl = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
const missing = [];
const used = new Set();
function fig(name, cap) {
  const f = name + '.jpg';
  if (!fs.existsSync(IMG + f)) { missing.push(name); return ''; }
  used.add(f);
  figN++;
  const phone = /^(12-field|03-mobile|03-pwa|03-start-0[89]|23-myhr-01|26-exp-0[789])/.test(name);
  const doc = /^(17-dev-07|09-quotes-15|27-rep-04)/.test(name);
  return `<figure class="${phone ? 'phone' : doc ? 'doc' : ''}"><img src="images/${f}" alt="${esc(cap)}"><figcaption><span class="fn">شكل ${figN}</span> ${inl(cap)}</figcaption></figure>`;
}
const ul = (a) => '<ul>' + a.map((x) => `<li>${inl(x)}</li>`).join('') + '</ul>';
const ol = (a) => '<ol class="steps">' + a.map((x) => `<li>${inl(x)}</li>`).join('') + '</ol>';
function table(head, rows, cls) {
  return `<table class="${cls || ''}"><thead><tr>${head.map((h) => `<th>${inl(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${inl(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}
const box = (kind, title, body) => `<div class="box ${kind}"><b>${esc(title)}</b>${typeof body === 'string' ? `<p>${inl(body)}</p>` : ul(body)}</div>`;

const toc = [];
const exercises = [];
function chapter(n, c) {
  const id = 'ch' + n;
  toc.push({ id, n, title: c.title, group: c.group, subs: [] });
  let h = `<section class="chapter" id="${id}"><h1><span class="cn">${n}</span><span class="mk">CHMK${n}X</span>${esc(c.title)}</h1>`;
  if (c.purpose) h += `<div class="lead">${inl(c.purpose)}</div>`;
  if (c.who) h += box('info', 'من يستخدمه وبأي صلاحية', c.who);
  if (c.tour && c.tour.length) {
    h += `<h2>جولة في الشاشة</h2>`;
    if (c.tourText) h += `<p>${inl(c.tourText)}</p>`;
    for (const [img, cap] of c.tour) h += fig(img, cap);
  }
  if (c.tasks && c.tasks.length) {
    h += `<h2>المهام خطوة بخطوة</h2>`;
    c.tasks.forEach((t, i) => {
      h += `<div class="task"><h3>${n}.${i + 1} ${esc(t.t)}</h3>`;
      if (t.note) h += `<p>${inl(t.note)}</p>`;
      h += ol(t.steps);
      for (const [img, cap] of t.figs || []) h += fig(img, cap);
      if (t.result) h += box('ok', 'النتيجة المتوقعة', t.result);
      if (t.known) h += box('warn', 'ملاحظة', t.known);
      h += '</div>';
    });
  }
  if (c.tips && c.tips.length) h += box('tip', 'نصائح', c.tips);
  if (c.mistakes && c.mistakes.length) {
    h += `<h2>أخطاء شائعة وطريقة إصلاحها</h2>` + table(['المشكلة', 'السبب والحل'], c.mistakes);
  }
  if (c.known) h += box('warn', 'ملاحظة حول سلوك النظام الحالي', c.known);
  if (c.exercise) {
    h += `<div class="exercise"><h2>تمرين عملي</h2><p><b>المطلوب:</b> ${inl(c.exercise[0])}</p><p><b>النتيجة المتوقعة:</b> ${inl(c.exercise[1])}</p></div>`;
    exercises.push({ n, title: c.title, ex: c.exercise });
  }
  if (c.quiz && c.quiz.length) {
    h += `<div class="quiz"><h2>اختبر نفسك</h2><ol>${c.quiz.map((q) => `<li>${inl(q[0])}</li>`).join('')}</ol>`;
    h += `<details open><summary>الإجابات</summary><ol>${c.quiz.map((q) => `<li>${inl(q[1])}</li>`).join('')}</ol></details></div>`;
  }
  h += '</section>';
  return h;
}

const CSS = `
@font-face{font-family:'NotoAr';src:url('../../frontend/public/fonts/noto-sans-arabic-arabic-400-normal.woff') format('woff');font-weight:400;unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF;}
@font-face{font-family:'NotoAr';src:url('../../frontend/public/fonts/noto-sans-arabic-arabic-700-normal.woff') format('woff');font-weight:700;unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF;}
@font-face{font-family:'NotoAr';src:url('../../frontend/public/fonts/noto-sans-arabic-latin-400-normal.woff') format('woff');font-weight:400;unicode-range:U+0000-00FF;}
@font-face{font-family:'NotoAr';src:url('../../frontend/public/fonts/noto-sans-arabic-latin-700-normal.woff') format('woff');font-weight:700;unicode-range:U+0000-00FF;}
:root{--amber:#f59e0b;--amber-d:#b45309;--wash:#fdf6e9;--ink:#1c1917;--soft:#57514c;--line:#e2dfda;--red:#dc2626;--ok:#067647}
*{box-sizing:border-box}
html{direction:rtl}
body{font-family:'NotoAr','Segoe UI',Tahoma,sans-serif;color:var(--ink);line-height:1.85;font-size:11.5pt;margin:0;background:#fff}
@page{size:A4;margin:18mm 16mm 20mm 16mm;@bottom-center{content:counter(page);font-size:9pt;color:#857d76}}
@page:first{margin:0;@bottom-center{content:''}}
.cover{height:297mm;page-break-after:always;background:linear-gradient(160deg,#1c1917 0%,#2b2318 60%,#3d2b0c 100%);color:#fff;display:flex;flex-direction:column;justify-content:center;padding:30mm 24mm;position:relative}
.cover .bar{width:60mm;height:5px;background:var(--amber);margin-bottom:12mm}
.cover h1{font-size:34pt;line-height:1.3;margin:0 0 6mm;color:#fff}
.cover h2{font-size:16pt;font-weight:400;color:#fcd9a0;margin:0 0 20mm;border:0}
.cover .meta{font-size:11pt;color:#d6cfc6}
.cover .badge{position:absolute;left:24mm;bottom:24mm;font-size:10pt;color:#a89f94}
h1{font-size:22pt;color:var(--ink);border-bottom:4px solid var(--amber);padding-bottom:3mm;margin:0 0 6mm;display:flex;align-items:center;gap:4mm;line-height:1.4}
.chapter{page-break-before:always}
.mk{font-size:2px;color:#fefefe;position:absolute}
.cn{background:var(--amber);color:#1c1917;border-radius:8px;min-width:12mm;height:12mm;display:inline-flex;align-items:center;justify-content:center;font-size:16pt;padding:0 3mm}
h2{font-size:15pt;color:var(--amber-d);margin:7mm 0 3mm;border-right:5px solid var(--amber);padding-right:3mm;break-after:avoid}
h3{font-size:12.5pt;margin:5mm 0 2mm;color:#1c1917;break-after:avoid}
.lead{font-size:12.5pt;background:var(--wash);border-radius:8px;padding:4mm 5mm;margin-bottom:4mm}
p{margin:0 0 3mm}
ul,ol{margin:0 0 3mm;padding-right:7mm}
li{margin-bottom:1.2mm}
code{font-family:Consolas,monospace;background:#f3f0ea;border-radius:4px;padding:0 4px;direction:ltr;unicode-bidi:embed;font-size:.92em}
ol.steps{counter-reset:s;list-style:none;padding:0}
ol.steps li{counter-increment:s;position:relative;padding:1.5mm 11mm 1.5mm 0;border-bottom:1px dotted var(--line)}
ol.steps li:before{content:counter(s);position:absolute;right:0;top:2mm;width:7mm;height:7mm;border-radius:50%;background:var(--amber);color:#1c1917;font-weight:700;text-align:center;line-height:7mm;font-size:10pt}
figure{margin:4mm auto;text-align:center;break-inside:avoid}
figure img{max-width:100%;border:1px solid var(--line);border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,.12)}
figure.phone img{max-height:150mm;max-width:75mm}
figure.doc img{max-height:185mm;max-width:100%;width:auto}
figcaption{font-size:9.5pt;color:var(--soft);margin-top:1.5mm}
.fn{background:var(--red);color:#fff;border-radius:10px;padding:0 6px;font-size:8.5pt;margin-left:4px}
table{border-collapse:collapse;width:100%;margin:3mm 0 5mm;font-size:10pt;break-inside:auto}
th{background:#1c1917;color:#fff;padding:2mm 3mm;text-align:right}
td{border:1px solid var(--line);padding:1.6mm 3mm;vertical-align:top}
tr{break-inside:avoid}
tbody tr:nth-child(even){background:#faf8f4}
.box{border-radius:8px;padding:3mm 5mm;margin:4mm 0;break-inside:avoid;border-right:5px solid}
.box b{display:block;margin-bottom:1mm}
.box p,.box ul{margin:0}
.box.info{background:#eef5ff;border-color:#3b82f6}
.box.tip{background:#f0faf4;border-color:var(--ok)}
.box.warn{background:#fff4e5;border-color:var(--amber)}
.box.ok{background:#f0faf4;border-color:var(--ok)}
.box.bad{background:#fef3f2;border-color:#b42318}
.exercise{background:var(--wash);border:2px dashed var(--amber);border-radius:10px;padding:2mm 6mm;margin:6mm 0;break-inside:avoid}
.exercise h2{border:0;padding:0;margin-top:2mm}
.quiz{border:1px solid var(--line);border-radius:10px;padding:2mm 6mm;margin:5mm 0;break-inside:avoid}
.quiz h2{border:0;padding:0;margin-top:2mm}
details summary{font-weight:700;color:var(--ok);cursor:pointer}
.toc{page-break-after:always}
.toc a{color:var(--ink);text-decoration:none}
.toc .row{display:flex;gap:3mm;border-bottom:1px dotted var(--line);padding:1mm 0}
.toc .row .dots{flex:1;border-bottom:1px dotted #bbb;margin-bottom:5px}.toc .row .pg{color:var(--soft);min-width:8mm;text-align:left}
.toc .grp{font-weight:700;color:var(--amber-d);margin-top:4mm}
.part{page-break-before:always;page-break-after:always;height:240mm;display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
.part h1{font-size:30pt;border:0}
.part p{font-size:14pt;color:var(--soft)}
.legend span.c{display:inline-flex;width:6mm;height:6mm;border-radius:50%;background:var(--red);color:#fff;align-items:center;justify-content:center;font-size:9pt;font-weight:700;vertical-align:middle;margin-left:2mm}
.card{border:2px solid var(--amber);border-radius:12px;padding:4mm 6mm;margin:4mm 0;page-break-inside:avoid}
.card h3{margin-top:0}
svg text{font-family:'NotoAr','Segoe UI',Tahoma,sans-serif}
@media screen{body{max-width:210mm;margin:0 auto;padding:10mm}.cover{height:auto;min-height:297mm}}
`;

module.exports = { fig, ul, ol, table, box, inl, esc, chapter, CSS, toc, exercises, missing, used, IMG };
