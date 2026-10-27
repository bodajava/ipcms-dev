const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'ops@ipcms.dev');
await L.nav(p,'/complaints');
console.log(await p.locator('tbody tr').filter({hasText:'ظهور صراصير'}).first().innerText());
const row=()=>p.locator('tbody tr').filter({hasText:'ظهور صراصير'}).first();
await st('assign',async()=>{await row().locator('button').filter({hasText:'تعيين مسؤول'}).click();await p.waitForTimeout(800);await L.pick(p,'المسؤول','Quality');await L.shot(p,'25-cmp-03-assign',[{field:'المسؤول',n:1,side:'r'},{sel:'button[type=submit]',n:2}]);await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(1500)});
await st('retreat',async()=>{await row().locator('button').filter({hasText:'إعادة معالجة'}).click();await p.waitForTimeout(800);await L.pick(p,'الزيارة التي يُعاد تنفيذها','VST');await L.fill(p,'السبب','ظهرت الصراصير بعد يومين من المعالجة');await L.shot(p,'25-cmp-04-retreat',[{field:'الزيارة التي',n:1,side:'r'},{field:'السبب',n:2,side:'r'},{text:'حجز إعادة المعالجة',sel:'button',n:3}]);await L.dclick(p,'حجز إعادة المعالجة');await p.waitForTimeout(1500);console.log('RT',await L.toast(p))});
console.log(await row().innerText());
await b.close()})
