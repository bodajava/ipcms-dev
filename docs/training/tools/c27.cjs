const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/reports');await p.waitForTimeout(1200);
console.log(await p.evaluate(()=>[...document.querySelectorAll('main h2,main h3')].map(h=>h.innerText.trim()).join(' | ')));
await L.shot(p,'27-rep-01-top',[{text:'آخر 7 يوم',sel:'main button',n:1},{text:'آخر 30 يوم',sel:'main button',n:2},{text:'آخر 90 يوم',sel:'main button',n:3},{text:'القوائم المالية الكاملة',sel:'main a,main button',n:4},{text:'PDF رسمي',sel:'main button',n:5}]);
await p.evaluate(()=>window.scrollTo(0,900));await p.waitForTimeout(400);await L.shot(p,'27-rep-02-mid');
await p.evaluate(()=>window.scrollTo(0,1900));await p.waitForTimeout(400);await L.shot(p,'27-rep-03-low');
const dp=p.waitForEvent('download',{timeout:20000}).catch(()=>null);
await p.evaluate(()=>window.scrollTo(0,0));
await p.locator('main button').filter({hasText:'PDF رسمي'}).first().click();
const d=await dp;if(d){await d.saveAs('dl/report1.pdf');console.log('DL',d.suggestedFilename())}else console.log('no download',await L.txt(p).catch(()=>''));
await b.close()})
