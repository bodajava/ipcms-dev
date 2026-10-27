const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/purchases');
await st('bill',async()=>{const row=p.locator('tbody tr').filter({hasText:'PO-2026-000001'});await row.locator('button').filter({hasText:'فاتورة'}).click();await p.waitForTimeout(1200);console.log('BILL',(await L.dlg(p)).slice(0,500));await L.shot(p,'20-pur-09-bill-from-po');await L.esc(p)});
await L.click(p,'طلبات الشراء',{sel:'main a'});await p.waitForTimeout(1200);
await L.shot(p,'20-pur-10-requisitions',[{text:'طلب شراء جديد',sel:'main button',n:1},{text:'طلباتي فقط',sel:'main button',n:2},{text:'اعتماد',sel:'tbody button',n:3},{text:'رفض',sel:'tbody button',n:4}]);
await st('newreq',async()=>{await L.click(p,'طلب شراء جديد',{sel:'main button'});await L.pick(p,'التسليم إلى','Main warehouse');await L.fill(p,'مطلوب قبل','2026-11-12');await L.fill(p,'سبب الطلب','نقص أقنعة التنفس قبل بدء برنامج المطاعم');await L.pick(p,'الصنف','PRD-MASK').catch(()=>L.pick(p,'الصنف','أقنعة'));await L.fill(p,'الكمية','50');await L.fill(p,'التكلفة التقديرية','35');
 await L.shot(p,'20-pur-11-new-requisition',[{field:'التسليم إلى',n:1,side:'r'},{field:'مطلوب قبل',n:2,side:'r'},{field:'سبب الطلب',n:3,side:'r'},{field:'الصنف',n:4,side:'r'},{field:'الكمية',n:5},{sel:'button[type=submit]',n:6}]);await L.esc(p)});
await b.close()})
