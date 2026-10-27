const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'quality@ipcms.dev');
await L.nav(p,'/quality');await p.locator('main a').filter({hasText:/^عدم المطابقة$/}).first().click();await p.waitForTimeout(1200);
await p.locator('tbody tr').first().locator('button').first().click();await p.waitForTimeout(1200);
await st('v1',async()=>{await L.dclick(p,'تحقق');await L.fill(p,'ملاحظة التحقق','تم فحص المحطتين ميدانيًا وهما مقفلتان وموسومتان.');await L.dclick(p,'فعال — تحقق');await p.waitForTimeout(1500)});
await st('c2',async()=>{await L.dclick(p,'إنجاز');await L.fill(p,'ما الذي تم','أُضيف بند "الغطاء مقفل" إلى جولة المراجعة لكل المحطات.');await L.dclick(p,'حفظ');await p.waitForTimeout(1500)});
await st('v2',async()=>{const d=p.locator('[role=dialog]').last();await d.locator('button').filter({hasText:'تحقق'}).first().click();await p.waitForTimeout(800);await L.fill(p,'ملاحظة التحقق','البند مُفعّل في قائمة الجولة منذ هذا الأسبوع.');await L.dclick(p,'فعال — تحقق');await p.waitForTimeout(1500)});
await L.shot(p,'24-qa-16-ready-to-close',[{text:'ملاحظة الإغلاق',sel:'label,div,span',n:1,side:'r'},{text:'إغلاق عدم المطابقة',sel:'button',n:2},{text:'إلغاء عدم المطابقة',sel:'button',n:3}]);
await st('close',async()=>{await L.fill(p,'ملاحظة الإغلاق','أُغلقت بعد التحقق من فعالية الإجراءين.');await L.dclick(p,'إغلاق عدم المطابقة');await p.waitForTimeout(1800);console.log('CLOSED',(await L.txt(p)).slice(0,250));await L.shot(p,'24-qa-17-ncr-closed')});
await b.close()})
