const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/sites');
await p.locator('tbody tr').filter({hasText:'Delta Foods'}).locator('button').filter({hasText:'الأجهزة والخريطة'}).click();await p.waitForTimeout(2500);
await L.shot(p,'17-dev-06-qr-button',[{text:'طباعة ملصقات QR',sel:'button',n:1}]);
const dp=p.waitForEvent('download',{timeout:30000});await L.dclick(p,'طباعة ملصقات QR');const d=await dp;await d.saveAs('dl/labels.pdf');console.log(d.suggestedFilename());
await b.close()})
