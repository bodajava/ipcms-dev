const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/purchases');
const row=()=>p.locator('tbody tr').filter({hasText:'PO-2026-000001'});
await row().locator('button').filter({hasText:/استلام/}).first().click();await p.waitForTimeout(1000);
const d=p.locator('[role=dialog]').last();const ins=d.locator('input');console.log('inputs',await ins.count());
await L.fill(p,'الكمية المستلمة','40');await L.fill(p,'رقم التشغيلة','PM-2612');await L.fill(p,'تاريخ الصلاحية','2028-08-31');await L.fill(p,'ملاحظات الاستلام','استلام أول شحنة، الباقي بعد أسبوع');
await L.shot(p,'20-pur-07-receive',[{field:'الكمية المستلمة',n:1,side:'r'},{field:'رقم التشغيلة',n:2,side:'r'},{field:'تاريخ الصلاحية',n:3,side:'r'},{text:'تسجيل الاستلام',sel:'button',n:4}]);
await L.dclick(p,'تسجيل الاستلام');await p.waitForTimeout(1800);
console.log(await row().innerText());
await L.shot(p,'20-pur-08-partial');
await L.click(p,'طلبات الشراء',{sel:'main a'});await p.waitForTimeout(1200);
await st('req',async()=>{await L.click(p,'طلب شراء جديد',{sel:'main button'});console.log('REQ',await L.dlg(p));await L.shot(p,'tmp-req')});
await b.close()})
