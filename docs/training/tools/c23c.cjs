const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/hr');
await p.locator('main a').filter({hasText:/^الرواتب$/}).first().click();await p.waitForTimeout(1200);
await p.locator('tbody tr').filter({hasText:'PAY-2026-10'}).locator('button').first().click();await p.waitForTimeout(1500);
await L.shot(p,'23-hr-12-run-draft',[{text:'راجع قبل الاعتماد',sel:'div,p,h3,span',n:1,side:'r'},{text:'إعادة الاحتساب',sel:'button',n:2},{text:'اعتماد',sel:'button',n:3},{text:'مسير الرواتب PDF',sel:'button',n:4},{text:'إضافة بند',sel:'button',n:5},{text:'حذف المسودة',sel:'button',n:6}]);
await L.dclick(p,'اعتماد');await p.waitForTimeout(1800);console.log('APPR',(await L.txt(p)).slice(0,300));
console.log(await p.evaluate(()=>[...document.querySelectorAll('[role=dialog] button')].map(b=>b.innerText.trim()).filter(x=>!x.includes('PDF')&&x!=='إضافة بند').join(' | ')));
await L.shot(p,'23-hr-13-run-approved');
await b.close()})
