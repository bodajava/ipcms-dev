const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{
 // Android: simulate beforeinstallprompt
 let {b,p}=await L.launch(true);
 await p.goto(L.BASE+'/ar/login/');await p.waitForTimeout(1800);
 await p.evaluate(()=>{const e=new Event('beforeinstallprompt');e.prompt=()=>Promise.resolve();e.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(e)});await p.waitForTimeout(600);
 console.log(await p.evaluate(()=>[...document.querySelectorAll('button')].filter(e=>e.offsetParent).map(x=>(x.innerText||x.getAttribute('aria-label')||'').trim()).join(' | ')));
 await L.shot(p,'03-pwa-01-android-install',[{text:'ثبّت التطبيق',sel:'button',n:1}]);
 await b.close();
 // iPhone UA
 const {chromium}=require('C:/ipcms/frontend/node_modules/.pnpm/playwright-core@1.62.1/node_modules/playwright-core');
 const br=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const ctx=await br.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,locale:'ar',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'});
 const q=await ctx.newPage();await q.goto(L.BASE+'/ar/login/');await q.waitForTimeout(2000);
 console.log('IOS',await q.evaluate(()=>document.body.innerText.split(String.fromCharCode(10)).filter(Boolean).join(' | ').slice(0,300)));
 await q.screenshot({path:L.OUT+'03-pwa-02-ios-hint.png'});await br.close();
 // technician mobile
 ({b,p}=await L.launch(true));await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1200);
 await st('start',async()=>{await p.locator('button').filter({hasText:'بدء الزيارة'}).first().click();await p.waitForTimeout(2000);
  await L.shot(p,'12-field-02-started',[{text:'جارية',sel:'span,div',n:1,dlg:false},{text:'تسجيل العمل',sel:'button',n:2}])});
 await st('bell',async()=>{await p.locator('header button[aria-label^="الإشعارات"],button[aria-label^="الإشعارات"]').first().click();await p.waitForTimeout(900);await L.shot(p,'03-mobile-bell',[{text:'تفعيل',sel:'button',n:1},{text:'تعليم الكل كمقروء',sel:'button',n:2}]);await L.esc(p)});
 await st('menu',async()=>{await p.locator('button').filter({hasText:/^T/}).first().click();await p.waitForTimeout(800);console.log('MENU',await p.evaluate(()=>(document.querySelector('[role=menu]')||document.body).innerText.split(String.fromCharCode(10)).join(' | ').slice(0,300)));await L.shot(p,'03-mobile-usermenu')});
 await st('myhr',async()=>{await p.locator('[role=menuitem]').filter({hasText:'خدماتي الوظيفية'}).click();await p.waitForTimeout(2000);console.log(p.url(),await L.main(p,600));await L.shot(p,'23-myhr-01-mobile',null,{full:true})});
 await b.close();
 // supervisor mobile nav
 ({b,p}=await L.launch(true));await L.login(p,'supervisor@ipcms.dev');await p.waitForTimeout(1200);
 await st('nav',async()=>{await L.shot(p,'03-mobile-dashboard');await p.locator('button[aria-label="فتح قائمة التنقل"]').click();await p.waitForTimeout(800);await L.shot(p,'03-mobile-nav-drawer')});
 await b.close()})
