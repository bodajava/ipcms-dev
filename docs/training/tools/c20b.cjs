const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/purchases');
const row=()=>p.locator('tbody tr').filter({hasText:'PO-2026-000001'});
await row().locator('button').filter({hasText:'إرسال للاعتماد'}).click();await p.waitForTimeout(1500);
console.log(await row().innerText());
const acts=await row().locator('button').allInnerTexts();console.log(acts);
await L.shot(p,'20-pur-05-po-submitted',[{text:'اعتماد',sel:'tbody button',n:1},{text:'رفض',sel:'tbody button',n:2}]);
await row().locator('button').filter({hasText:/^اعتماد$/}).click().catch(()=>console.log('no approve'));await p.waitForTimeout(1500);
console.log(await row().innerText());
const a2=await row().locator('button').allInnerTexts();console.log(a2);
await L.shot(p,'20-pur-06-po-approved');
const rcv=row().locator('button').filter({hasText:/استلام/});
if(await rcv.count()){await rcv.first().click();await p.waitForTimeout(1200);console.log('RCV',await L.txt(p));await L.shot(p,'20-pur-07-receive',[{sel:'input',n:1},{sel:'button[type=submit]',n:2}])}
await b.close()})
