const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'ops@ipcms.dev');
await L.nav(p,'/contracts');
const row=p.locator('tbody tr').filter({hasText:'CTR-2026-000003'});
await row.locator('button').filter({hasText:'إدارة'}).first().click();await p.waitForTimeout(1000);
await L.pick(p,'الفني الافتراضي','Technician');await L.pick(p,'الفريق الافتراضي','Cairo field team A');
await L.shot(p,'10-contracts-03-manage',[{field:'الفني الافتراضي',n:1,side:'r'},{field:'الفريق الافتراضي',n:2,side:'r'},{text:'إنشاء الزيارات الناقصة',sel:'button',n:3},{text:'إعداد التجديد',sel:'button',n:4},{text:'تحديث الحالة',sel:'button',n:5}]);
await L.dclick(p,'إنشاء الزيارات الناقصة');await p.waitForTimeout(2500);console.log('gen',await L.toast(p),(await L.txt(p)).slice(0,300));
await L.shot(p,'10-contracts-04-generated');
await L.dclick(p,'إعداد التجديد');await p.waitForTimeout(800);console.log('RENEW',await L.txt(p));
await L.shot(p,'10-contracts-05-renew');
await b.close()})
