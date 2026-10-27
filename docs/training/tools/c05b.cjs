const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
await L.nav(p,'/leads');
await L.click(p,'فتح',{sel:'tbody button',i:0});
console.log((await L.txt(p)).slice(0,120));
await L.dclick(p,'تحويل إلى عميل');
await L.fill(p,'العنوان','طريق الكورنيش، مدينة نصر');
await L.shot(p,'05-leads-06-convert',[{text:'عميل جديد',sel:'button',n:1},{text:'عميل حالي',sel:'button',n:2},{field:'اسم العميل',n:3,side:'r'},{field:'إنشاء أول موقع',n:4,side:'r'},{field:'العنوان',n:5,side:'r'},{sel:'button[type=submit]',n:6}]);
await L.dclick(p,'حفظ',{sel:'button[type=submit]'});await p.waitForTimeout(2000);
console.log('RES',(await L.txt(p)).slice(0,400),await L.toast(p));
await L.shot(p,'05-leads-07-converted');
await b.close()})
