const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'ops@ipcms.dev');
await L.nav(p,'/contracts');
await L.shot(p,'10-contracts-01-list',[{text:'تصدير PDF',sel:'button',n:1},{text:'المستند',sel:'tbody button',n:2},{text:'الزيارات',sel:'tbody button',n:3},{text:'إدارة',sel:'tbody button',n:4},{text:'التوقيع',sel:'th',n:5}]);
const row=p.locator('tbody tr').filter({hasText:'CTR-2026-000003'});
await row.locator('button').filter({hasText:'المستند'}).first().click();await p.waitForTimeout(1000);
await L.shot(p,'10-contracts-02-document',[{text:'توقيع',sel:'button',n:1},{text:'PDF رسمي',sel:'button',n:2}]);
await p.keyboard.press('Escape');await p.waitForTimeout(500);
await row.locator('button').filter({hasText:'إدارة'}).first().click();await p.waitForTimeout(1000);
console.log(await L.txt(p));
const d=p.locator('[role=dialog]').last();
console.log(await p.evaluate(()=>[...document.querySelectorAll('[role=dialog]')].pop().innerHTML.replace(/class="[^"]*"/g,'').replace(/<svg.*?<\/svg>/g,'').replace(/<select.*?<\/select>/g,'').slice(0,3000)));
await L.shot(p,'10-contracts-03-manage-a');
await b.close()})
