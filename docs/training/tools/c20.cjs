const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/purchases');
await st('sup',async()=>{await L.click(p,'الموردون',{sel:'main button'});
 await L.fill(p,'كود المورد','SUP-DELTA');await L.fill(p,'اسم المورد','شركة الدلتا للمبيدات');await L.fill(p,'مسؤول التواصل','أ. كريم فتحي');await L.fill(p,'الهاتف','01234567890');
 await L.shot(p,'20-pur-02-suppliers',[{field:'كود المورد',n:1,side:'r'},{field:'اسم المورد',n:2,side:'r'},{text:'تعديل',sel:'button',n:3},{text:'إيقاف',sel:'button',n:4},{text:'حفظ',sel:'button',n:5}]);
 await L.dclick(p,'حفظ');await p.waitForTimeout(1200);await L.esc(p)});
await st('po',async()=>{await L.click(p,'أمر شراء جديد',{sel:'main button'});
 await L.pick(p,'المورد','SUP-DELTA');await L.pick(p,'مخزن الاستلام','WH-MAIN');await L.fill(p,'موعد التوريد','2026-11-05');
 await L.pick(p,'الصنف','PRD-PERM');await L.fill(p,'الكمية','60');await L.fill(p,'تكلفة الوحدة','85');await L.fill(p,'الملاحظات','التسليم صباحًا مع شهادة التحليل');
 await L.shot(p,'20-pur-03-new-po',[{field:'المورد',n:1,side:'r'},{field:'مخزن الاستلام',n:2,side:'r'},{field:'موعد التوريد',n:3,side:'r'},{field:'الصنف',n:4,side:'r'},{field:'الكمية',n:5},{field:'تكلفة الوحدة',n:6},{sel:'button[type=submit]',n:7}]);
 await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000)});
await L.shot(p,'20-pur-04-po-list');
console.log(await L.main(p,900));console.log(await p.evaluate(()=>[...document.querySelectorAll('main button')].map(b=>b.innerText.trim()).filter(Boolean).join(' | ')));
await b.close()})
