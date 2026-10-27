const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'finance@ipcms.dev');
await L.nav(p,'/invoices');
const row=()=>p.locator('tbody tr').filter({hasText:'INV-2026-000007'}).first();
await row().locator('button').filter({hasText:'عكس دفعة'}).click();await p.waitForTimeout(800);
await L.dclick(p,'عكس هذه الدفعة');await p.waitForTimeout(700);
await p.waitForTimeout(100);try{await L.fill(p,'السبب','تم تسجيل الدفعة على فاتورة غير صحيحة بالخطأ')}catch(e){await p.locator('[role=dialog]').last().locator('input,textarea').last().fill('تم تسجيل الدفعة على فاتورة غير صحيحة بالخطأ')}
await L.shot(p,'14-invoices-09-reverse-dialog',[{text:'عكس هذه الدفعة',sel:'button',n:1},{sel:'input,textarea',n:2},{text:'إلغاء',sel:'button',n:3}]);
await L.dclick(p,'عكس هذه الدفعة');await p.waitForTimeout(2500);console.log('AFTER',(await L.txt(p).catch(()=>'')).slice(0,300),await L.toast(p));console.log(await row().innerText());
await L.shot(p,'14-invoices-10-after-reverse');
await L.esc(p);await row().locator('button').filter({hasText:/^إلغاء$/}).click();await p.waitForTimeout(800);await L.fill(p,'السبب','أُنشئت للتجربة');await L.shot(p,'14-invoices-06-cancel',[{field:'السبب',n:1,side:'r'},{text:'حفظ',sel:'button',n:2}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);console.log(await row().innerText());
await L.shot(p,'14-invoices-08-cancelled');
await b.close()})
