const L=require('./lib.cjs');const st=L.step;
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'admin@ipcms.dev');
await L.nav(p,'/hr');
await p.locator('main a').filter({hasText:/^الرواتب$/}).first().click();await p.waitForTimeout(1200);
await p.locator('tbody tr').filter({hasText:'PAY-2026-10'}).locator('button').first().click();await p.waitForTimeout(1500);
await L.dclick(p,'تسجيل الصرف');await p.waitForTimeout(900);console.log('PAY',(await L.dlg(p)));
await L.shot(p,'23-hr-14-pay-run',[{sel:'[role=combobox]',n:1},{sel:'input[type=date]',n:2},{sel:'button[type=submit]',n:3}]);
await b.close()})
