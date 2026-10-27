const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{
 let {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
 await L.nav(p,'/quotes');await L.click(p,'عرض سعر جديد');
 await L.pick(p,'العميل','فندق النخيل');await p.waitForTimeout(800);
 await L.fill(p,'الموضوع','برنامج مكافحة شهري — فندق النخيل');
 await L.pick(p,'المعاينة','INS-2026-000004');
 const d=p.locator('[role=dialog]').last();
 await d.locator('section [role=combobox]').first().click();await p.waitForTimeout(300);await p.locator('[role=option]').filter({hasText:'مكافحة آفات عامة'}).first().click();
 await d.locator('section textarea').first().fill('زيارة شهرية: مطبخ الفندق ومخزن الأغذية وغرفة النفايات');
 await L.fill(p,'الكمية','12');await L.fill(p,'سعر الوحدة','2000');await L.fill(p,'صالح حتى','2026-11-30');
 await L.dscroll(p,0);
 await L.shot(p,'09-quotes-02b-with-inspection',[{field:'العميل',n:1,side:'r'},{field:'الموضوع',n:2,side:'r'},{field:'الموقع',n:3,side:'r'},{field:'المعاينة',n:4,side:'l'},{text:'إضافة بند',sel:'button',n:5}]);
 console.log(await L.toast(p));
 await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000);
 console.log((await L.main(p,300)));
 await b.close();
 // duplicate product
 ({b,p}=await L.launch());await L.login(p,'warehouse@ipcms.dev');console.log('WH landing',p.url());
 await L.nav(p,'/inventory');await L.click(p,'منتج جديد');await L.fill(p,'الكود','PRD-PERM');await L.fill(p,'الاسم بالإنجليزية','Dup');await L.fill(p,'الاسم بالعربية','مكرر');
 await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);console.log((await L.txt(p)).slice(-120));
 await L.shot(p,'18-inv-10-duplicate-code',[{field:'الكود',n:1,side:'r'}]);
 await b.close();
})
