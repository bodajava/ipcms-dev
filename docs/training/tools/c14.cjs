const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'finance@ipcms.dev');
await L.nav(p,'/invoices');
await L.shot(p,'14-invoices-01-list',[{text:'فاتورة جديدة',sel:'button',n:1},{text:'كل الحالات',sel:'button',n:2},{text:'PDF',sel:'tbody button',n:3},{text:'تسجيل دفعة',sel:'tbody button',n:4},{text:'المتبقي',sel:'th',n:5},{text:'تصدير PDF',sel:'button',n:6}]);
await L.click(p,'فاتورة جديدة');
await L.pick(p,'العميل','شركة الواحة');await p.waitForTimeout(800);await L.pick(p,'العقد','CTR-2026-000003');
const d=p.locator('[role=dialog]').last();
await d.locator('input[placeholder="الوصف"]').fill('الدفعة الأولى (50%) — عقد مكافحة مطعم الواحة');
await L.fill(p,'الكمية','1');await L.fill(p,'سعر الوحدة','8570');await L.fill(p,'تاريخ الاستحقاق','2026-11-10');
await L.shot(p,'14-invoices-02-new',[{field:'العميل',n:1,side:'r'},{field:'العقد',n:2,side:'r'},{sel:'input[placeholder="الوصف"]',n:3},{field:'الكمية',n:4},{field:'سعر الوحدة',n:5},{field:'نسبة الضريبة',n:6},{field:'تاريخ الاستحقاق',n:7},{field:'إصدار فوري',n:8,side:'r'},{sel:'button[type=submit]',n:9}]);
await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000);
const row=p.locator('tbody tr').filter({hasText:'الواحة'}).first();
console.log(await row.innerText());await L.shot(p,'14-invoices-03-draft');
await b.close()})
