const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'finance@ipcms.dev');
await L.nav(p,'/invoices');
const row=p.locator('tbody tr').filter({hasText:'INV-2026-000005'});
await row.locator('button').filter({hasText:'إلغاء'}).click();await p.waitForTimeout(900);console.log(await L.dlg(p));
try{await L.fill(p,'السبب','أُنشئت بالخطأ للعميل الخطأ')}catch(e){console.log('no reason field')}
await L.shot(p,'14-invoices-06-cancel',[{sel:'input,textarea',n:1},{sel:'button[type=submit]',n:2}]);
await L.dclick(p,'تأكيد').catch(()=>L.dclick(p,'إلغاء الفاتورة')).catch(()=>L.dclick(p,'حفظ'));await p.waitForTimeout(1500);
console.log(await row.innerText());
await L.shot(p,'14-invoices-08-cancelled',[{text:'ملغاة',sel:'tbody span,tbody div',n:1,dlg:false}]);
await b.close()})
