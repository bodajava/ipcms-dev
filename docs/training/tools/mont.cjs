const L = require('./lib.cjs');
const fs = require('fs');
const path = require('path');
L.run(async () => {
  const files = process.argv.slice(3);
  const { b, p } = await L.launch();
  const u = (f) => 'file:///' + path.resolve(f).split(path.sep).join('/');
  const html = '<body style="margin:0;background:#444;display:flex;gap:6px;padding:6px;flex-wrap:wrap;width:1500px">' + files.map((f) => `<img src="${u(f)}" style="height:620px">`).join('');
  fs.writeFileSync('mont.html', html);
  await p.setViewportSize({ width: 1500, height: 700 });
  await p.goto(u('mont.html'));
  await p.waitForTimeout(600);
  await p.screenshot({ path: process.argv[2], fullPage: true });
  await b.close();
});
