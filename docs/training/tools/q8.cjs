const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch(true);
p.on('response',r=>{if(/custody|inventory/.test(r.url()))console.log(r.status(),r.url())});
await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1200);
await p.locator('button').filter({hasText:'تسجيل العمل'}).first().click();await p.waitForTimeout(2500);
const d=p.locator('[role=dialog]').last();await d.locator('button').filter({hasText:'إضافة خامة'}).click();await p.waitForTimeout(500);
await d.locator('[role=combobox]').last().click();await p.waitForTimeout(600);
console.log(await p.evaluate(()=>[...document.querySelectorAll('[role=option]')].slice(0,4).map(o=>o.innerText.trim()).join(' | ')));
await b.close()})
