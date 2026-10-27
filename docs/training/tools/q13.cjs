const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();await L.login(p,'warehouse@ipcms.dev');await p.waitForTimeout(1200);console.log(p.url());await L.shot(p,'03-roles-warehouse');await b.close()})
