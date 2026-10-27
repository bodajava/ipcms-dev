const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'marketing@ipcms.dev');
console.log('landing',p.url());
await L.nav(p,'/marketing');await p.waitForTimeout(800);
await st('kpi',()=>L.shot(p,'16-mkt-01-kpis',[{text:'30 يومًا',sel:'button',n:1},{text:'العملاء المحتملون',sel:'p,span,div',n:2,dlg:false},{text:'مسار التحويل',sel:'h2,h3,div',n:3},{text:'العائد على الاستثمار',sel:'p,span,div',n:4}]));
await st('camplist',async()=>{await p.evaluate(()=>window.scrollTo(0,650));await p.waitForTimeout(400);await L.shot(p,'16-mkt-02-campaigns',[{text:'حملة جديدة',sel:'button',n:1},{text:'كل الحالات',sel:'button',n:2},{text:'فتح',sel:'tbody button',n:3},{text:'تصدير PDF',sel:'button',n:4}]);await p.evaluate(()=>window.scrollTo(0,0))});
await st('newcamp',async()=>{await L.click(p,'حملة جديدة');
 await L.fill(p,'الاسم','حملة رمضان — المطاعم والمقاهي');await L.pick(p,'القناة الرئيسية','إنستجرام');await L.fill(p,'تبدأ','2027-02-10');await L.fill(p,'تنتهي','2027-03-12');await L.fill(p,'الميزانية','20000');await L.fill(p,'الجمهور المستهدف','أصحاب المطاعم والمقاهي في القاهرة الكبرى');await L.fill(p,'الهدف','الحصول على 40 عميلًا محتملًا قبل رمضان');
 await L.shot(p,'16-mkt-03-new-campaign',[{field:'الاسم',n:1,side:'r'},{field:'القناة الرئيسية',n:2,side:'r'},{field:'تبدأ',n:3,side:'r'},{field:'الميزانية',n:4,side:'r'},{field:'الجمهور المستهدف',n:5,side:'r'},{sel:'button[type=submit]',n:6}]);
 await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500)});
await st('detail',async()=>{await p.evaluate(()=>window.scrollTo(0,650));await p.waitForTimeout(300);await p.locator('tbody tr').filter({hasText:'Summer'}).first().locator('button').filter({hasText:'فتح'}).click();await p.waitForTimeout(1000);
 await L.shot(p,'16-mkt-04-campaign-detail',[{text:'تعديل',sel:'button',n:1},{text:'إضافة إعلان',sel:'button',n:2},{text:'تسجيل إنفاق',sel:'button',n:3},{text:'تم إنفاق',sel:'p,span,div',n:4}]);
 await L.dclick(p,'إضافة إعلان');console.log('AD',await L.dlg(p));await L.shot(p,'16-mkt-05-new-ad');await p.keyboard.press('Escape');await p.waitForTimeout(500);
 await L.dclick(p,'تسجيل إنفاق');console.log('SPEND',await L.dlg(p));await L.shot(p,'16-mkt-06-spend');await L.esc(p);await L.esc(p)});
await st('targets',async()=>{await p.evaluate(()=>window.scrollTo(0,99999));await p.waitForTimeout(400);await L.shot(p,'16-mkt-07-team',[{text:'تحديد المستهدف',sel:'button',n:1},{text:'المسوق',sel:'th',n:2}]);
 await L.click(p,'تحديد المستهدف',{sel:'button'});await L.fill(p,'العملاء المحتملون','25');await L.shot(p,'16-mkt-08-target');await L.esc(p)});
await b.close()})
