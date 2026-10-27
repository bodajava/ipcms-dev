const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/purchases');await L.click(p,'الموردون',{sel:'main button'});
await p.evaluate(()=>{const d=[...document.querySelectorAll('[role=dialog]')].pop();[...d.querySelectorAll('*')].filter(e=>e.children.length>=2&&/Smoke Supplier/.test(e.innerText||'')&&(e.innerText||'').split('Smoke Supplier').length===2&&e.querySelectorAll('button').length===2).forEach(e=>e.style.display='none')});
await L.fill(p,'كود المورد','SUP-NEW');await L.fill(p,'اسم المورد','شركة النيل للمعدات');await L.fill(p,'مسؤول التواصل','أ. سمير فؤاد');await L.fill(p,'الهاتف','01234000000');
console.log('smoke visible:',await p.evaluate(()=>[...document.querySelectorAll('[role=dialog] *')].filter(e=>e.offsetParent&&e.children.length===0&&/Smoke/.test(e.innerText||'')).length));
await L.shot(p,'20-pur-02-suppliers',[{text:'Al-Mostakbal Auto Service',sel:'div,p,span',n:1,side:'r'},{text:'تعديل',sel:'button',n:2},{text:'إيقاف',sel:'button',n:3},{field:'كود المورد',n:4,side:'r'},{field:'اسم المورد',n:5,side:'r'},{text:'حفظ',sel:'button',n:6}]);
await b.close()})
