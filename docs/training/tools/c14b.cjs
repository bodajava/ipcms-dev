const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'finance@ipcms.dev');
await L.nav(p,'/invoices');
const row=p.locator('tbody tr').filter({hasText:'INV-2026-000004'});
await row.locator('button').filter({hasText:'تسجيل دفعة'}).click();await p.waitForTimeout(800);
await L.fill(p,'المبلغ','5000');await L.fill(p,'المرجع','TRF-558201');
await L.pick(p,'استُلمت في','CASH').catch(async e=>{console.log('recv pick fail');});
await L.shot(p,'14-invoices-04-payment',[{field:'المبلغ',n:1,side:'r'},{field:'طريقة الدفع',n:2,side:'r'},{field:'المرجع',n:3,side:'r'},{field:'استُلمت في',n:4,side:'r'},{field:'تاريخ الاستلام',n:5,side:'r'},{sel:'button[type=submit]',n:6}]);
await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000);
console.log(await row.innerText());await L.shot(p,'14-invoices-05-partial',[{text:'مدفوعة جزئيًا',sel:'span,div',n:1,dlg:false}]);
await row.locator('button').filter({hasText:'إلغاء'}).click();await p.waitForTimeout(1000);console.log('CANCEL',await L.txt(p));await L.shot(p,'14-invoices-06-cancel');
await p.keyboard.press('Escape').catch(()=>{});
await b.close()})
