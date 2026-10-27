const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{
 let {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
 await L.nav(p,'/customers');
 await L.shot(p,'06-customers-01-list',[{text:'عميل جديد',sel:'button',n:1},{text:'ابحث بالاسم',sel:'input',n:2},{text:'فتح الملف',sel:'tbody button',n:3,side:'tl'},{text:'التاريخ',sel:'tbody button',n:4,side:'tr'},{text:'تصدير PDF',sel:'button',n:5}]);
 await L.nav(p,'/quotes');
 await p.locator('tbody tr').filter({hasText:'QT-2026-000007'}).locator('a').first().click();await p.waitForTimeout(1800);
 await L.shot(p,'09-quotes-16-detail-with-inspection',[{text:'مسودة',sel:'main span',n:1},{text:'إرسال',sel:'main button',n:2}]);
 await b.close();
 ({b,p}=await L.launch());await L.login(p,'admin@ipcms.dev');
 await L.nav(p,'/finance');await p.locator('main a').filter({hasText:/^الخزائن والبنوك$/}).first().click();await p.waitForTimeout(1200);
 await p.locator('main button').filter({hasText:'تحويل'}).first().click();await p.waitForTimeout(700);
 await L.pick(p,'من','CASH-MAIN');await L.pick(p,'إلى','BANK-CIB');await L.fill(p,'المبلغ','3000');await L.fill(p,'البيان','إيداع نقدية في البنك');
 await L.shot(p,'15-fin-04-transfer',[{field:'من',n:1,side:'r'},{field:'إلى',n:2,side:'l'},{field:'المبلغ',n:3,side:'r'},{field:'البيان',n:4,side:'r'},{sel:'button[type=submit]',n:5}]);
 // 403 check for limited role
 await b.close();
 ({b,p}=await L.launch());const bad=[];p.on('response',r=>{if(r.status()===403)bad.push(r.url())});await L.login(p,'sales@ipcms.dev');await p.waitForTimeout(2500);console.log('403s for sales:',bad.length,bad.slice(0,3));
 await b.close()})
