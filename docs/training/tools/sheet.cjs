// contact sheet: node sheet.cjs prefixRegex out.png
const L = require('./lib.cjs');
const fs = require('fs');
const path = require('path');
L.run(async () => {
  const re = new RegExp(process.argv[2]);
  const files = fs.readdirSync(L.OUT).filter(f => re.test(f) && f.endsWith('.png')).sort();
  const { b, p } = await L.launch();
  const html = '<body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:6px;width:1500px">' +
    files.map(f => `<div style="color:#fff;font:12px sans-serif"><img src="file:///${L.OUT}${f}" style="width:100%;height:300px;object-fit:contain;background:#444">${f}</div>`).join('');
  const hp = path.join(__dirname, 'sheet.html');
  fs.writeFileSync(hp, html);
  await p.setViewportSize({ width: 1500, height: 900 });
  await p.goto('file:///' + hp.split(path.sep).join('/'));
  await p.waitForTimeout(800);
  await p.screenshot({ path: path.join(__dirname, process.argv[3] || 'sheet.png'), fullPage: true });
  console.log(files.length, 'files');
  await b.close();
});
