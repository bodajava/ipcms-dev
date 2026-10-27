const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch(true);await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1200);
await L.shot(p,'12-field-02-started',[{text:'فحص الأجهزة',sel:'button',n:1},{text:'تسجيل العمل',sel:'button',n:2}]);
await st('devchk',async()=>{await p.locator('button').filter({hasText:'فحص الأجهزة'}).first().click();await p.waitForTimeout(1500);
 const d=p.locator('[role=dialog]').last();
 await d.getByText('GLB-002').first().click();await p.waitForTimeout(600);
 await d.locator('button').filter({hasText:/^منخفض$/}).first().click();await d.locator('input[type=number]').first().fill('3');
 await d.locator('textarea').first().fill('التقاط 3 حشرات صغيرة').catch(()=>{});
 await L.shot(p,'12-field-07-device-check',[{text:'الخريطة',sel:'button',n:1},{text:'تسجيل 18',sel:'button',n:2},{text:'سليمة',sel:'button',n:3},{text:'منخفض',sel:'button',n:4},{text:'حفظ القراءة',sel:'button',n:5}]);
 await d.locator('button').filter({hasText:'حفظ القراءة'}).click();await p.waitForTimeout(1500);
 await d.locator('button').filter({hasText:/تسجيل \d+ غير مفحوصة/}).click();await p.waitForTimeout(2000);
 await L.shot(p,'12-field-08-device-done',[{text:'تم فحص',sel:'div,span,p',n:1,side:'r'}])});
await st('mat',async()=>{await L.esc(p);await p.locator('button').filter({hasText:'تسجيل العمل'}).first().click();await p.waitForTimeout(1200);
 await p.waitForTimeout(3000);const d=p.locator('[role=dialog]').last();await d.locator('button').filter({hasText:'إضافة خامة'}).click();await p.waitForTimeout(500);
 await d.locator('[role=combobox]').last().click();await p.waitForTimeout(600);
 console.log(await p.evaluate(()=>[...document.querySelectorAll('[role=option]')].map(o=>o.innerText.trim()).join(' | ')));
 await L.shot(p,'12-field-09-material-picker',[{text:'★',sel:'[role=option]',n:1}])});
await b.close()})
