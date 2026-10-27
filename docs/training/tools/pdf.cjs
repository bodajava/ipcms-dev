const L=require('./lib.cjs');
L.run(async()=>{const {b,p}=await L.launch();p.setDefaultTimeout(180000);
await p.goto('file:///'+require('path').join(__dirname,'..','training-manual-ar.html').split(require('path').sep).join('/')+'',{waitUntil:'load'});await p.waitForTimeout(3000);
await p.evaluate(()=>document.fonts.ready);
await p.pdf({path:require('path').join(__dirname,'..','training-manual-ar.pdf'),preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
console.log('ok');await b.close()})
