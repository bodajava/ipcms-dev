const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/staff');await p.waitForTimeout(800);
await L.shot(p,'22-staff-01-overview',[{text:'إضافة سجل',sel:'button',n:1},{text:'يحتاج مراجعة قبل الإسناد',sel:'h2,h3,div,span,p',n:2},{text:'حضور اليوم',sel:'h2,h3,div,span,p',n:3},{text:'الحسابات',sel:'h2,h3,div,span,p',n:4}]);
await st('att',async()=>{const row=p.locator('main').locator('text=Technician (seed)').first();
 const sel=p.locator('main [role=combobox]').filter({hasText:'غير مسجّل'});console.log('att selects',await sel.count());
 await sel.nth(7).click();await p.waitForTimeout(500);console.log('ATTOPTS',await p.evaluate(()=>[...document.querySelectorAll('[role=option]')].map(o=>o.innerText).join(' | ')));
 await p.locator('[role=option]').filter({hasText:'حاضر'}).first().click();await p.waitForTimeout(1000);
 await L.shot(p,'22-staff-02-attendance',[{text:'حاضر',sel:'main [role=combobox]',n:1}])});
await st('cred',async()=>{await L.click(p,'إضافة سجل',{sel:'main button'});await L.pick(p,'الموظف','Warehouse');await L.pick(p,'النوع','رخصة');await L.fill(p,'جهة الإصدار','وزارة الصحة');await L.fill(p,'البيان','رخصة تداول مبيدات خطرة');await L.fill(p,'تاريخ الإصدار','2026-01-10');await L.fill(p,'تاريخ الانتهاء','2027-01-09');
 await L.shot(p,'22-staff-03-credential',[{field:'الموظف',n:1,side:'r'},{field:'النوع',n:2,side:'r'},{field:'جهة الإصدار',n:3,side:'r'},{field:'تاريخ الانتهاء',n:4,side:'r'},{sel:'button[type=submit]',n:5}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1200)});
await st('acct',async()=>{await p.evaluate(()=>window.scrollTo(0,500));const h=p.locator('main').locator('text=إضافة حساب').first();await h.scrollIntoViewIfNeeded();await p.waitForTimeout(300);
 await L.shot(p,'22-staff-04-accounts',[{text:'إضافة حساب',sel:'button',n:1},{text:'الصلاحيات',sel:'main button',n:2},{text:'إيقاف',sel:'main button',n:3}]);
 await L.click(p,'إضافة حساب',{sel:'main button'});await L.fill(p,'الاسم بالكامل','محمود سعيد');await L.fill(p,'البريد الإلكتروني','mahmoud@ipcms.dev');await L.pick(p,'الدور','فني');await L.fill(p,'كلمة المرور','Demo#Pass2026!');
 await L.shot(p,'22-staff-05-new-account',[{field:'الاسم بالكامل',n:1,side:'r'},{field:'البريد الإلكتروني',n:2,side:'r'},{field:'الدور',n:3,side:'r'},{field:'كلمة المرور',n:4,side:'r'},{sel:'button[type=submit]',n:5}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500)});
await st('perm',async()=>{await L.click(p,'الصلاحيات',{sel:'main button'});await p.waitForTimeout(900);await L.shot(p,'22-staff-06-user-perms',[{text:'سماح',sel:'button',n:1},{text:'منع',sel:'button',n:2},{text:'حسب الدور',sel:'button',n:3},{text:'حفظ الاستثناءات',sel:'button',n:4}]);await L.esc(p)});
await b.close()})
