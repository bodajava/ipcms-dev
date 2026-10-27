const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
await L.nav(p,'/quotes');
await p.locator('tbody tr').filter({hasText:'الواحة'}).first().locator('a').first().click();await p.waitForTimeout(1800);
const dp=p.waitForEvent('download',{timeout:25000});
await p.locator('main button').filter({hasText:/^PDF$/}).first().click();
const d=await dp;await d.saveAs('dl/quote5.pdf');console.log('DL',d.suggestedFilename());
await b.close()})
