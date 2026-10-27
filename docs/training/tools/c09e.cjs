const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
p.on('download',async d=>{await d.saveAs('dl/quote5.pdf');console.log('DL',d.suggestedFilename())});
await L.nav(p,'/quotes');
await p.locator('tbody tr').filter({hasText:'QT-2026-000003'}).locator('a').first().click();await p.waitForTimeout(1800);
console.log(await p.evaluate(()=>[...document.querySelectorAll('main button')].map(b=>b.innerText.trim()).join(' | ')));
await st('send',async()=>{await p.locator('main button').filter({hasText:'إرسال'}).first().click();await p.waitForTimeout(1500)});
await st('reject',async()=>{await p.locator('main button').filter({hasText:'رفض'}).first().click();await p.waitForTimeout(800);await L.fill(p,'السبب','العميل وجد سعرًا أقل لدى منافس');await L.shot(p,'09-quotes-09-reject',[{field:'السبب',n:1,side:'r'},{sel:'button[type=submit]',n:2}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1800)});
console.log(await p.evaluate(()=>[...document.querySelectorAll('main button')].map(b=>b.innerText.trim()).join(' | ')));
await L.shot(p,'09-quotes-13-rejected',[{text:'مرفوض',sel:'main span',n:1},{text:'إصدار تعديل',sel:'main button',n:2}]);
await st('revise',async()=>{await p.locator('main button').filter({hasText:'إصدار تعديل'}).first().click();await p.waitForTimeout(1500);console.log('REV',(await L.dlg(p)).slice(0,300),p.url());await L.shot(p,'09-quotes-14-revise')});
await b.close()})
