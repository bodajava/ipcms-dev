const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'quality@ipcms.dev');
await L.nav(p,'/quality');await p.locator('main a').filter({hasText:/^التدقيقات$/}).first().click();await p.waitForTimeout(1200);
await st('exec',async()=>{await p.locator('tbody tr').filter({hasText:'QA-2026-000003'}).locator('button').filter({hasText:/تنفيذ|بدء/}).first().click();await p.waitForTimeout(1200);
 const d=p.locator('[role=dialog]').last();
 console.log(await p.evaluate(()=>{const d=[...document.querySelectorAll('[role=dialog]')].pop();const e=[...d.querySelectorAll('*')].find(x=>x.innerText&&x.innerText.trim()==='مطابق'&&!x.children.length);return e?e.tagName+' '+e.parentElement.outerHTML.replace(/class="[^"]*"/g,'').slice(0,400):'none'}));
 const ok=d.getByText('مطابق',{exact:true}),bad=d.getByText('غير مطابق',{exact:true});
 console.log('ok',await ok.count(),'bad',await bad.count());
 for(const i of [0,1,3,4])await ok.nth(i).click();await bad.nth(2).click();
 await d.getByText('★★★★',{exact:true}).first().click().catch(()=>console.log('no star'));
 await d.locator('textarea').first().fill('محطتان مفتوحتان في السور الخارجي، تم قفلهما أثناء الزيارة.').catch(()=>{});
 await L.shot(p,'24-qa-08-execute',[{text:'مطابق',sel:'button',n:1},{text:'غير مطابق',sel:'button',i:2,n:2},{text:'لا ينطبق',sel:'button',n:3}]);
 await L.dscroll(p,'end');await L.shot(p,'24-qa-09-execute-end',[{text:'إرسال التدقيق',sel:'button',n:1},{text:'الملخص',sel:'label,h3,h4,div,span',n:2,side:'r'}]);
 await L.dclick(p,'إرسال التدقيق');await p.waitForTimeout(2200);console.log('SUBMIT',(await L.txt(p)).slice(0,300),await L.toast(p));await L.shot(p,'24-qa-10-audit-result')});
await b.close()})
