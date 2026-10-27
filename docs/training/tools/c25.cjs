const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'ops@ipcms.dev');
await L.nav(p,'/complaints');
await L.shot(p,'25-cmp-01-list',[{text:'شكوى جديدة',sel:'main button',n:1},{text:'الخطورة',sel:'th',n:2},{text:'تعيين مسؤول',sel:'tbody button',n:3},{text:'حل الشكوى',sel:'tbody button',n:4},{text:'إعادة معالجة',sel:'tbody button',n:5},{text:'تسجيل عدم مطابقة',sel:'tbody button',n:6}]);
await st('new',async()=>{await L.click(p,'شكوى جديدة',{sel:'main button'});await L.pick(p,'العميل','شركة الواحة');await p.waitForTimeout(600);await L.pick(p,'الموقع','مطعم الواحة');await L.pick(p,'الخطورة','عالي');await L.fill(p,'الموضوع','ظهور صراصير في المطبخ بعد المعالجة');await L.fill(p,'الوصف','أبلغ المدير عن مشاهدة صراصير صغيرة قرب المخزن بعد يومين من الرش.');
 await L.shot(p,'25-cmp-02-new',[{field:'العميل',n:1,side:'r'},{field:'الموقع',n:2,side:'r'},{field:'الخطورة',n:3,side:'r'},{field:'الموضوع',n:4,side:'r'},{field:'الوصف',n:5,side:'r'},{sel:'button[type=submit]',n:6}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500)});
const row=()=>p.locator('tbody tr').filter({hasText:'ظهور صراصير'}).first();
await st('assign',async()=>{await row().locator('button').filter({hasText:'تعيين مسؤول'}).click();await p.waitForTimeout(800);console.log('ASSIGN',await L.dlg(p));await L.pick(p,'المسؤول','Supervisor').catch(()=>{});await L.shot(p,'25-cmp-03-assign');await L.dclick(p,'حفظ');await p.waitForTimeout(1200)});
await st('retreat',async()=>{await row().locator('button').filter({hasText:'إعادة معالجة'}).click();await p.waitForTimeout(800);console.log('RETREAT',await L.dlg(p));await L.shot(p,'25-cmp-04-retreat');await L.esc(p)});
await st('resolve',async()=>{await row().locator('button').filter({hasText:'حل الشكوى'}).click();await p.waitForTimeout(800);await L.fill(p,'السبب الجذري','تراكم بقايا طعام خلف الثلاجة وتسريب صرف قديم');await L.fill(p,'الإجراء التصحيحي','معالجة موضعية إضافية وإصلاح التسريب وتوصية بالتنظيف اليومي');
 await L.shot(p,'25-cmp-05-resolve',[{field:'السبب الجذري',n:1,side:'r'},{field:'الإجراء التصحيحي',n:2,side:'r'},{field:'إغلاق الشكوى أيضًا',n:3,side:'r'},{sel:'button[type=submit]',n:4}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);await L.shot(p,'25-cmp-06-resolved')});
await b.close()})
