const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{
 let {b,p}=await L.launch();
 // setup wizard: status is mocked on the client only; nothing is submitted
 await p.route('**/api/backend/setup/status',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({configured:false})}));
 await p.route('**/api/backend/setup/complete',r=>r.abort());
 await p.goto(L.BASE+'/ar/setup/');await p.waitForTimeout(2500);
 console.log(p.url(),await L.dlg(p),(await p.innerText('body')).split(String.fromCharCode(10)).filter(Boolean).join(' | ').slice(0,400));
 const ins=p.locator('input');console.log('inputs',await ins.count());
 await p.locator('label').filter({hasText:'اسم الشركة (عربي)'}).locator('xpath=..').locator('input').fill('شركة الأمان لمكافحة الآفات');
 await p.locator('label').filter({hasText:'اسم الشركة (إنجليزي)'}).locator('xpath=..').locator('input').fill('Al Aman Pest Control');
 await p.locator('label').filter({hasText:'الرقم الضريبي'}).locator('xpath=..').locator('input').fill('123-456-789');
 await p.locator('label').filter({hasText:'الهاتف'}).locator('xpath=..').locator('input').fill('0227001234');
 await p.locator('label').filter({hasText:'المدينة'}).locator('xpath=..').locator('input').fill('القاهرة');
 await L.shot(p,'29-setup-01-company',[{field:'اسم الشركة (عربي)',n:1,dlg:false},{field:'الرقم الضريبي',n:2},{field:'العملة',n:3},{text:'التالي',sel:'button',n:4}]);
 await p.locator('button').filter({hasText:'التالي'}).click();await p.waitForTimeout(800);
 await p.locator('label').filter({hasText:'الاسم الكامل'}).locator('xpath=..').locator('input').fill('المدير العام');
 await p.locator('label').filter({hasText:'البريد الإلكتروني'}).locator('xpath=..').locator('input').fill('admin@yourcompany.com');
 await p.locator('label').filter({hasText:'كلمة المرور'}).locator('xpath=..').locator('input').fill('Example#2026');
 await L.shot(p,'29-setup-02-admin',[{field:'الاسم الكامل',n:1},{field:'البريد الإلكتروني',n:2},{field:'كلمة المرور',n:3},{text:'إنهاء الإعداد',sel:'button',n:4},{text:'رجوع',sel:'button',n:5}]);
 await b.close();
 ({b,p}=await L.launch());await L.login(p,'admin@ipcms.dev');
 await L.nav(p,'/permissions');await p.waitForTimeout(1000);
 await L.shot(p,'28-perm-01-matrix',[{text:'مصفوفة الأدوار',sel:'[role=tab]',n:1},{text:'استثناءات المستخدمين',sel:'[role=tab]',n:2},{text:'استعادة الافتراضي',sel:'button',n:3},{text:'الصلاحية',sel:'th',n:4},{sel:'tbody input,tbody [role=checkbox],tbody button',i:3,n:5}]);
 await st('exc',async()=>{await p.locator('[role=tab]').filter({hasText:'استثناءات المستخدمين'}).click();await p.waitForTimeout(900);await L.shot(p,'28-perm-02-exceptions')});
 await b.close()})
