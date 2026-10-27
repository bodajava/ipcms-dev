const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
await L.nav(p,'/quotes');
await p.locator('tbody tr').filter({hasText:'الواحة'}).locator('a').first().click();await p.waitForTimeout(2000);
const sign=async(idx,name,role,shot)=>{
 await p.locator('main button').filter({hasText:/^توقيع$/}).first().click();await p.waitForTimeout(800);
 await L.fill(p,'الصفة',role);await L.draw(p);
 await p.locator('[role=dialog]').last().locator('label').filter({hasText:'أقرّ'}).click();
 if(shot)await L.shot(p,shot,[{field:'اسم الموقّع',n:1,side:'r'},{field:'الصفة',n:2,side:'r'},{sel:'canvas',n:3},{text:'مسح',sel:'button',n:4},{text:'أقرّ',sel:'label',n:5},{text:'حفظ التوقيع',sel:'button',n:6}]);
 await L.dclick(p,'حفظ التوقيع');await p.waitForTimeout(1500);console.log('signed',await L.toast(p));};
await sign(1,'','مدير المبيعات',null);
await L.shot(p,'09-quotes-11-signed',null,{});
await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));await p.waitForTimeout(500);
await L.shot(p,'09-quotes-11b-signatures');
await p.locator('main button').filter({hasText:'قبول'}).first().click();await p.waitForTimeout(900);
await L.fill(p,'تاريخ البداية','2026-10-28');await L.fill(p,'تاريخ النهاية','2027-10-27');await L.fill(p,'نطاق العمل','زيارة شهرية لمطعم الواحة: رش وجل صراصير وطعوم قوارض، مع جولة مراقبة');
await L.shot(p,'09-quotes-10-accept',[{field:'الموقع',n:1,side:'r'},{field:'التكرار',n:2,side:'r'},{field:'تاريخ البداية',n:3,side:'r'},{field:'تاريخ النهاية',n:4,side:'r'},{field:'نطاق العمل',n:5,side:'r'},{field:'إنشاء جدول الزيارات',n:6,side:'r'},{sel:'button[type=submit]',n:7}]);
await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2500);
console.log('accepted',await L.toast(p));
await L.shot(p,'09-quotes-12-accepted',[{text:'العقد الناتج',sel:'h3,h2,div,span',n:1,dlg:false}]);
console.log((await p.innerText('main')).split(String.fromCharCode(10)).filter(Boolean).join(' | ').slice(-500));
await b.close()})
