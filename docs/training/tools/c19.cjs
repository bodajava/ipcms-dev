const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/stock-alerts');await p.waitForTimeout(800);
await L.shot(p,'19-alerts-01-list',[{text:'مفتوح 5',sel:'button',n:1},{text:'كل الأنواع',sel:'button',n:2},{text:'كل المخازن',sel:'button',n:3},{text:'إعادة الفحص الآن',sel:'button',n:4},{text:'اطلعت',sel:'tbody button',n:5},{text:'الخطورة',sel:'th',n:6}]);
await st('policy',async()=>{await p.evaluate(()=>window.scrollTo(0,0));const h=p.locator('h2,h3').filter({hasText:'سياسة التنبيهات'});await h.scrollIntoViewIfNeeded();await p.waitForTimeout(300);await L.shot(p,'19-alerts-02-policy',[{text:'حفظ السياسة',sel:'button',n:1}])});
await st('ack',async()=>{await p.evaluate(()=>window.scrollTo(0,0));await p.locator('tbody tr').first().locator('button').filter({hasText:'اطلعت'}).click();await p.waitForTimeout(1200);await L.shot(p,'19-alerts-03-acked')});
await L.nav(p,'/purchases');
await L.shot(p,'20-pur-01-orders',[{text:'أمر شراء جديد',sel:'button',n:1},{text:'طلبات الشراء',sel:'a,button',n:2},{text:'الموردون',sel:'a,button',n:3},{text:'كل الحالات',sel:'button',n:4}]);
await st('suppliers',async()=>{await L.click(p,'الموردون',{sel:'main a,main button'});await p.waitForTimeout(1200);console.log(p.url(),await L.main(p,500));console.log(await p.evaluate(()=>[...document.querySelectorAll('main button')].map(b=>b.innerText.trim()).filter(Boolean).join(' | ')));await L.shot(p,'20-pur-02-suppliers')});
await b.close()})
