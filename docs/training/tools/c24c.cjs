const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'quality@ipcms.dev');
await L.nav(p,'/quality');await p.locator('main a').filter({hasText:/^عدم المطابقة$/}).first().click();await p.waitForTimeout(1200);
await L.shot(p,'24-qa-11-ncr-list',[{text:'تسجيل عدم مطابقة',sel:'main button',n:1},{text:'كل المصادر',sel:'main button',n:2},{text:'المفتوحة فقط',sel:'main button',n:3},{text:'فتح',sel:'tbody button',n:4}]);
await p.locator('tbody tr').first().locator('button').first().click();await p.waitForTimeout(1200);
await L.shot(p,'24-qa-12-ncr-file',[{text:'السبب الجذري',sel:'h3,h4,label,div,span',n:1,side:'r'},{text:'إضافة إجراء',sel:'button',n:2},{text:'لا يمكن الإغلاق بعد',sel:'div,p,span',n:3,side:'r'}]);
await st('addcapa',async()=>{await L.dclick(p,'إضافة إجراء');console.log('ADDCAPA',await L.dlg(p));await L.shot(p,'24-qa-13-add-capa');await L.esc(p)});
await st('verify',async()=>{await L.dclick(p,'تحقق');await p.waitForTimeout(800);console.log('VERIFY',await L.dlg(p));await L.shot(p,'24-qa-14-verify');await L.esc(p)});
await st('complete',async()=>{await L.dclick(p,'إنجاز');await p.waitForTimeout(800);console.log('COMPLETE',await L.dlg(p));await L.shot(p,'24-qa-15-complete-capa');await L.esc(p)});
await b.close()})
