const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'supervisor@ipcms.dev');
await L.nav(p,'/expenses');
await L.shot(p,'26-exp-01-mine',[{text:'تسجيل مصروف',sel:'main button',n:1},{text:'كل الحالات',sel:'main button',n:2},{text:'الحالة',sel:'th',n:3}]);
await st('new',async()=>{await L.click(p,'تسجيل مصروف',{sel:'main button'});await L.pick(p,'البند','وقود');await L.fill(p,'المبلغ','350');await L.fill(p,'تاريخ الصرف','2026-10-26');await L.fill(p,'المصروف على إيه','سولار سيارة الخدمة — زيارة الدقي');await L.fill(p,'المرجع','إيصال 7741');await L.fill(p,'المدفوع له','محطة التعاون');
 await L.shot(p,'26-exp-02-new',[{field:'البند',n:1,side:'r'},{field:'المبلغ',n:2,side:'r'},{field:'تاريخ الصرف',n:3,side:'r'},{field:'المصروف على إيه',n:4,side:'r'},{field:'صورة الإيصال',n:5,side:'r'},{field:'صُرفت بالفعل من',n:6,side:'r'},{sel:'button[type=submit]',n:7}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);await L.shot(p,'26-exp-03-submitted')});
await b.close();
const B=await L.launch();const q=B.p;await L.login(q,'finance@ipcms.dev');
await L.nav(q,'/expenses');
await L.shot(q,'26-exp-04-approve-list',[{text:'اعتماد',sel:'tbody button',n:1},{text:'رفض',sel:'tbody button',n:2},{text:'صرف',sel:'tbody button',n:3}]);
await st('reject',async()=>{await q.locator('tbody tr').filter({hasText:'Parking fees'}).locator('button').filter({hasText:'رفض'}).click();await q.waitForTimeout(800);console.log('REJ',await L.dlg(q));await L.shot(q,'26-exp-05-reject');await L.esc(q)});
await st('approve',async()=>{await q.locator('tbody tr').filter({hasText:'سولار'}).locator('button').filter({hasText:'اعتماد'}).click();await q.waitForTimeout(1500);console.log(await q.locator('tbody tr').filter({hasText:'سولار'}).innerText())});
await st('pay',async()=>{await q.locator('tbody tr').filter({hasText:'سولار'}).locator('button').filter({hasText:'صرف'}).click();await q.waitForTimeout(800);await L.pick(q,'صُرفت من','CASH-MAIN');await L.fill(q,'تاريخ الصرف','2026-10-26');await L.shot(q,'26-exp-06-pay',[{field:'صُرفت من',n:1,side:'r'},{field:'تاريخ الصرف',n:2,side:'r'},{sel:'button[type=submit]',n:3}]);await L.dclick(q,'حفظ',{sel:'button[type=submit]'});await q.waitForTimeout(1500);console.log(await q.locator('tbody tr').filter({hasText:'سولار'}).innerText())});
await B.b.close()})
