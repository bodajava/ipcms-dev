const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/hr');
await st('payroll',async()=>{await p.locator('main a').filter({hasText:/^الرواتب$/}).first().click();await p.waitForTimeout(1200);
 await L.shot(p,'23-hr-10-payroll',[{text:'مسير شهر جديد',sel:'main button',n:1},{text:'فتح',sel:'tbody button',n:2}]);
 await L.click(p,'مسير شهر جديد',{sel:'main button'});await L.fill(p,'الشهر','2026-10');await L.shot(p,'23-hr-11-new-run',[{field:'الشهر',n:1,side:'r'},{sel:'button[type=submit]',n:2}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000);console.log('RUN',(await L.txt(p)).slice(0,500));
 await L.shot(p,'23-hr-12-run-draft')});
console.log(await p.evaluate(()=>[...document.querySelectorAll('[role=dialog] button')].map(b=>b.innerText.trim()).join(' | ')));
await b.close()})
