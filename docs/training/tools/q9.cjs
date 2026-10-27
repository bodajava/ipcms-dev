const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{
 let {b,p}=await L.launch(true);await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1000);
 await p.locator('a[href*="expenses"]').first().click();await p.waitForTimeout(2000);console.log(p.url(),await L.main(p,300));
 await L.shot(p,'26-exp-07-tech-list',[{text:'تسجيل مصروف',sel:'button',n:1}]);
 await st('new',async()=>{await L.click(p,'تسجيل مصروف',{sel:'button'});await L.pick(p,'البند','وقود');await L.fill(p,'المبلغ','180');await L.fill(p,'تاريخ الصرف','2026-10-27');await L.fill(p,'المصروف على إيه','سولار سيارة الخدمة — زيارة المصنع');
  await L.shot(p,'26-exp-08-tech-new',[{field:'البند',n:1,side:'r'},{field:'المبلغ',n:2,side:'r'},{field:'المصروف على إيه',n:3,side:'r'},{sel:'button[type=submit]',n:4}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500);await L.shot(p,'26-exp-09-tech-submitted')});
 await b.close();
 ({b,p}=await L.launch());
 await p.goto(L.BASE+'/ar/login/');await p.waitForTimeout(2000);
 await L.shot(p,'03-start-01-login',[{sel:'input[type=email]',n:1},{sel:'input[type=password]',n:2},{sel:'button[aria-label*="كلمة المرور"]',n:3,side:'tr'},{text:'نسيت كلمة المرور',sel:'button',n:4},{sel:'button[type=submit]',n:5}]);
 await p.locator('button').filter({hasText:'نسيت كلمة المرور'}).click();await p.waitForTimeout(700);await p.fill('[role=dialog] input[type=email]','admin@ipcms.dev');
 await L.shot(p,'03-start-02-forgot',[{sel:'input[type=email]',n:1},{text:'إرسال الرمز',sel:'button',n:2},{text:'إلغاء',sel:'button',n:3}]);
 await L.dclick(p,'إرسال الرمز');await p.waitForTimeout(1800);console.log('STEP2',await L.dlg(p));await L.shot(p,'03-start-02b-forgot-step2');
 await b.close();
 ({b,p}=await L.launch());await L.login(p,'admin@ipcms.dev');
 await p.locator('header button[aria-label^="الإشعارات"]').click();await p.waitForTimeout(900);
 await L.shot(p,'03-start-06-bell',[{text:'تفعيل',sel:'button',n:1},{text:'تعليم الكل كمقروء',sel:'button',n:2},{text:'فتح مركز التنبيهات',sel:'button',n:3}]);
 await b.close()})
