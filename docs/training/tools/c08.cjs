const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'ops@ipcms.dev');
await L.nav(p,'/inspections');
await L.shot(p,'08-insp-01-list',[{text:'جدولة معاينة',sel:'button',n:1},{text:'تسجيل النتائج',sel:'tbody button',n:2},{text:'الخطة',sel:'tbody button',n:3},{text:'التقرير',sel:'tbody button',n:4}]);
await L.click(p,'جدولة معاينة');
await L.pick(p,'العميل','فندق النخيل');await p.waitForTimeout(500);await L.pick(p,'الموقع','فندق النخيل');
await L.fill(p,'التاريخ والوقت','2026-10-28T10:00');await L.pick(p,'المعاين','Supervisor');await L.fill(p,'ملاحظات','فندق 60 غرفة: شكاوى من الصراصير في المطبخ والمخزن');
await L.shot(p,'08-insp-02-new',[{field:'العميل',n:1,side:'r'},{field:'الموقع',n:2,side:'r'},{field:'التاريخ والوقت',n:3,side:'r'},{field:'المعاين',n:4,side:'r'},{sel:'button[type=submit]',n:5}]);
await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);
await L.shot(p,'08-insp-03-saved');
// open findings of the new row (find row with فندق النخيل)
const row=p.locator('tbody tr').filter({hasText:'فندق النخيل'}).first();
await row.locator('button').filter({hasText:'تسجيل النتائج'}).click();await p.waitForTimeout(1200);
console.log(await L.dlg(p));console.log(await L.txt(p));
await L.shot(p,'08-insp-04-findings');
await b.close()})
