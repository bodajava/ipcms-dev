const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch(false,{geo:true});await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/sites');
const w=p.locator('tbody tr').filter({hasText:'مطعم الواحة'});
await w.locator('button').filter({hasText:'الأجهزة والخريطة'}).click();await p.waitForTimeout(2500);
await L.shot(p,'17-dev-01-pinned',[{text:'تحديد موقع المنشأة على الخريطة',sel:'button',n:1},{text:'المنشأة في موقعي الحالي',sel:'button',n:2},{text:'إضافة جهاز',sel:'button',n:3},{text:'إضافة مجموعة',sel:'button',n:4},{text:'القائمة',sel:'button',n:5}]);
if(0)await st('adddev',async()=>{await L.dclick(p,'إضافة جهاز');await L.fill(p,'الكود','RBS-001');await L.pick(p,'النوع','محطة طعوم قوارض');await L.pick(p,'الموضع','خارجي');await L.fill(p,'المكان بالتحديد','بجوار باب المخزن الخلفي');await L.fill(p,'ملاحظات','محطة مقفلة بمفتاح');
 await L.shot(p,'17-dev-02-add',[{field:'الكود',n:1,side:'r'},{field:'النوع',n:2,side:'r'},{field:'الموضع',n:3,side:'r'},{field:'المكان بالتحديد',n:4,side:'r'},{sel:'button[type=submit]',n:5}]);
 await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);
 await L.dclick(p,'إضافة جهاز');await L.fill(p,'الكود','ILT-001');await L.pick(p,'النوع','مصيدة ضوئية');await L.pick(p,'الموضع','داخلي');await L.fill(p,'المكان بالتحديد','المطبخ فوق منطقة التحضير');await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500)});
await st('list',async()=>{await L.dclick(p,'القائمة');await p.waitForTimeout(600);await L.shot(p,'17-dev-03-list-new',[{text:'طباعة ملصقات QR',sel:'button',n:1},{text:'سجل القراءات',sel:'button',n:2},{text:'تعديل',sel:'button',n:3},{text:'استبعاد',sel:'button',n:4}])});
await L.esc(p);
const d=p.locator('tbody tr').filter({hasText:'Delta Foods'});
await d.locator('button').filter({hasText:'الأجهزة والخريطة'}).click();await p.waitForTimeout(2500);
await L.shot(p,'17-dev-04-map-delta',[{text:'الخريطة',sel:'button',n:1},{text:'طباعة ملصقات QR',sel:'button',n:2},{text:'غير موضوعة على الخريطة',sel:'div,p,h3,span',n:3}]);
await st('readings',async()=>{await L.dclick(p,'القائمة');await p.waitForTimeout(600);await p.locator('[role=dialog]').last().locator('[aria-label="سجل القراءات"],[title="سجل القراءات"]').first().click();await p.waitForTimeout(1000);console.log('READINGS',(await L.txt(p)).slice(0,600));await L.shot(p,'17-dev-05-readings')});
await b.close()})
