const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{
 let {b,p}=await L.launch();
 await p.goto(L.BASE+'/ar/login/');await p.waitForTimeout(300);await L.shot(p,'tmp-splash');await p.waitForTimeout(2000);
 console.log('LOGIN',(await p.innerText('body')).split(String.fromCharCode(10)).filter(Boolean).join(' | ').slice(0,400));
 await b.close();
 ({b,p}=await L.launch());await L.login(p,'finance@ipcms.dev');
 await L.nav(p,'/invoices');
 console.log(await L.main(p,900));
 await b.close();
 ({b,p}=await L.launch(true));await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1200);
 console.log('TECH',await p.evaluate(()=>[...document.querySelectorAll('header a,header button,a,button')].filter(e=>e.offsetParent).map(e=>(e.getAttribute('aria-label')||e.innerText||'').trim()+'@'+(e.getAttribute('href')||'')).join(' | ')));
 await L.shot(p,'tmp-tech');
 await b.close();
})
