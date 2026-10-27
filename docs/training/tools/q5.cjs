const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch(true);await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1200);
await L.shot(p,'12-field-01-myday',[{text:'المصروفات',sel:'a',n:1},{text:'الاتجاهات',sel:'a',n:2},{text:'بدء الزيارة',sel:'button',n:3},{text:'تصدير PDF',sel:'button',n:4}]);
console.log(await p.evaluate(()=>[...document.querySelectorAll('button,a')].filter(e=>e.offsetParent).map(e=>(e.innerText||e.getAttribute('aria-label')||'').trim()).join(' | ')));
// in-progress visit => فحص الأجهزة
await st('dev',async()=>{await p.locator('button').filter({hasText:'فحص الأجهزة'}).first().click();await p.waitForTimeout(1500);console.log('DEVCHK',(await L.txt(p)).slice(0,900));await L.shot(p,'12-field-07-device-check')});
await b.close()})
