const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'sales@ipcms.dev');
await L.nav(p,'/quotes');
await p.locator('tbody tr').filter({hasText:'الواحة'}).locator('a').first().click();await p.waitForTimeout(2000);
// signature
await p.locator('main button').filter({hasText:'توقيع'}).first().click();await p.waitForTimeout(900);
console.log('SIGN',await L.dlg(p));
await L.shot(p,'09-quotes-08-sign-dialog');
await p.keyboard.press('Escape');await p.waitForTimeout(500);
await p.locator('main button').filter({hasText:'رفض'}).first().click();await p.waitForTimeout(900);
console.log('REJECT',await L.dlg(p));await L.shot(p,'09-quotes-09-reject');
await p.keyboard.press('Escape');await p.waitForTimeout(500);
await p.locator('main button').filter({hasText:'قبول'}).first().click();await p.waitForTimeout(900);
console.log('ACCEPT',await L.dlg(p));await L.shot(p,'09-quotes-10-accept');
await b.close()})
