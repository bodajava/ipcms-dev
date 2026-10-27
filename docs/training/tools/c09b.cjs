const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
await L.nav(p,'/quotes');
await p.locator('tbody tr').filter({hasText:'الواحة'}).locator('a').first().click();await p.waitForTimeout(2000);
await L.shot(p,'09-quotes-06-detail',[{text:'تعديل',sel:'main button',n:1},{text:'إرسال',sel:'main button',n:2},{text:'قبول',sel:'main button',n:3},{text:'رفض',sel:'main button',n:4},{text:'طباعة',sel:'main button',n:5},{text:'PDF',sel:'main button',n:6},{text:'توقيع',sel:'main button',n:7},{text:'مسودة',sel:'main span',n:8}]);
await p.locator('main button').filter({hasText:'إرسال'}).first().click();await p.waitForTimeout(1500);
console.log('SEND dlg',await L.txt(p),await L.toast(p));
await L.shot(p,'09-quotes-07-send');
await b.close()})
