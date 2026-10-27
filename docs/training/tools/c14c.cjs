const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'finance@ipcms.dev');
await L.nav(p,'/invoices');
await L.click(p,'فاتورة جديدة');
await L.pick(p,'العميل','Al Rehab');await p.waitForTimeout(600);
const d=p.locator('[role=dialog]').last();
await d.locator('input[placeholder="الوصف"]').fill('معالجة طارئة لفيلا — بند تجريبي');
await L.fill(p,'الكمية','1');await L.fill(p,'سعر الوحدة','1500');await L.fill(p,'تاريخ الاستحقاق','2026-11-20');
const chk=d.locator('label').filter({hasText:'إصدار فوري'}).locator('input,[role=checkbox]').first();
console.log('issue checked?',await chk.isChecked().catch(()=>'?'));
await chk.uncheck().catch(async()=>{await d.locator('label').filter({hasText:'إصدار فوري'}).click()});
await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000);
const row=p.locator('tbody tr').filter({hasText:'Al Rehab'}).first();console.log('DLGERR',(await L.txt(p)).slice(-200));
console.log(await row.innerText().catch(()=>'')); console.log('DLG',(await L.txt(p)).slice(-250));
await L.shot(p,'14-invoices-07-draft',[{text:'مسودة',sel:'tbody span,tbody div',n:1,dlg:false},{text:'إصدار',sel:'tbody button',n:2},{text:'إلغاء',sel:'tbody button',n:3}]);
await b.close()})
