const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch(true);await L.login(p,'technician@ipcms.dev');await p.waitForTimeout(1200);
await p.locator('button').filter({hasText:'فحص الأجهزة'}).first().click();await p.waitForTimeout(1500);
const d=p.locator('[role=dialog]').last();
await d.getByText('GLB-002',{exact:false}).first().click();await p.waitForTimeout(800);
console.log('DEV',await p.evaluate(()=>{const d=[...document.querySelectorAll('[role=dialog]')].pop();return [...d.querySelectorAll('label,input,textarea,button,[role=combobox]')].filter(e=>e.offsetParent).map(e=>e.tagName[0]+':'+(e.innerText||e.placeholder||e.getAttribute('aria-label')||e.type).trim().slice(0,40)).slice(0,40).join(' | ')}));
await L.shot(p,'tmp-devform');
await b.close()})
