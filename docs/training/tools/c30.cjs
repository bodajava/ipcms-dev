const L=require('./lib.cjs');const fs=require('fs');
const roles=[['admin','الإدارة العليا'],['ops','مدير العمليات'],['sales','مبيعات'],['supervisor','مشرف'],['warehouse','المخازن'],['finance','المالية'],['quality','مسؤول الجودة'],['marketing','التسويق']];
L.run(async()=>{const out={};
for(const [r,ar] of roles){const {b,p}=await L.launch();await L.login(p,r+'@ipcms.dev');await p.waitForTimeout(800);
 const nav=await p.evaluate(()=>[...document.querySelectorAll('aside a')].map(a=>a.innerText.trim()));
 out[r]={landing:p.url().replace(L.BASE,''),nav};
 await L.shot(p,'03-roles-'+r,r==='admin'?[{sel:'aside a',n:1,i:0},{text:'ابحث',sel:'header button',n:2},{sel:'header button[aria-label^="الإشعارات"]',n:3}]:null);
 await b.close();}
fs.writeFileSync('roles-nav.json',JSON.stringify(out,null,1));console.log(JSON.stringify(out));})
