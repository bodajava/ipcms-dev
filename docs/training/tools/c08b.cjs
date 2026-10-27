const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'supervisor@ipcms.dev');
await L.nav(p,'/inspections');
const row=p.locator('tbody tr').filter({hasText:'فندق النخيل'}).first();
await row.locator('button').filter({hasText:'تسجيل النتائج'}).click();await p.waitForTimeout(1200);
const d=p.locator('[role=dialog]').last();
for(const t of ['صراصير','قوارض']){await d.locator('label').filter({hasText:t}).first().click();await p.waitForTimeout(250)}
await L.shot(p,'08-insp-04-findings',[{field:'نمل',n:1,side:'r'},{text:'صراصير',sel:'label',n:2},{text:'قوارض',sel:'label',n:3}]);
const loc=d.locator('input[placeholder="المكان بالتحديد"]'),ev=d.locator('input[placeholder="الدليل المرصود"]');
await loc.nth(0).fill('المطبخ الرئيسي والمخزن');await ev.nth(0).fill('حشرات حية خلف الثلاجات وبقع براز');
await loc.nth(1).fill('غرفة النفايات الخلفية');await ev.nth(1).fill('آثار قرض وفضلات بالقرب من الصرف');
// severities: comboboxes of each finding
const cbs=d.locator('[role=combobox]');console.log('combos',await cbs.count());
await L.dscroll(p,0.2);
await L.shot(p,'08-insp-05-findings-detail',[{sel:'input[placeholder="المكان بالتحديد"]',n:1},{sel:'input[placeholder="الدليل المرصود"]',n:2},{text:'إضافة صور',sel:'button',n:3},{text:'إضافة رصد',sel:'button',n:4}]);
await d.locator('textarea').nth(0).fill('بقايا الطعام والرطوبة خلف أجهزة المطبخ');
await d.locator('textarea').nth(1).fill('فتحات الأنابيب غير مسدودة وباب الخدمة الخلفي');
await d.locator('textarea').nth(2).fill('التخزين مباشرة على الأرض وتسريب في الصرف');
await d.locator('textarea').nth(3).fill('رفع المخزون عن الأرض 15 سم، سدّ الفتحات، إصلاح التسريب');
await L.dscroll(p,0.55);
await L.shot(p,'08-insp-06-assessment',[{field:'التقييم العام للخطورة',n:1,side:'r'},{field:'مصادر الغذاء',n:2,side:'r'},{field:'التوصيات',n:3,side:'r'}]);
await L.dscroll(p,'end');
await d.locator('input[placeholder="اسم الموقّع"]').fill('أ. سامح رشدي');
await d.locator('input[placeholder="الصفة"]').fill('مدير الفندق');
await L.draw(p);
await d.locator('label').filter({hasText:'أقرّ بأنني'}).click();
await L.shot(p,'08-insp-07-signature',[{sel:'canvas',n:1},{text:'مسح',sel:'button',n:2},{text:'تراجع',sel:'button',n:3},{text:'أقرّ بأنني',sel:'label',n:4},{text:'إنهاء المعاينة',sel:'button',n:5}]);
await d.locator('button').filter({hasText:'إنهاء المعاينة'}).click();await p.waitForTimeout(2000);
console.log('toast',await L.toast(p),(await L.txt(p)).slice(0,200));
await L.shot(p,'08-insp-08-done');
await b.close()})
