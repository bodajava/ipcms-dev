const L=require('./lib.cjs');const fs=require('fs');const path=require('path');
L.run(async()=>{const titles=JSON.parse(fs.readFileSync('./titles.json','utf8'));
const {b,p}=await L.launch();p.setDefaultTimeout(120000);
const b64=fs.readFileSync(require('path').join(__dirname,'..','training-manual-ar.pdf')).toString('base64');
await p.goto('http://127.0.0.1:8080/ar/login/');
await p.addScriptTag({url:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'});
await p.evaluate(()=>{pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'});
const texts=await p.evaluate(async(b64)=>{const bin=atob(b64);const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const d=await pdfjsLib.getDocument({data:u}).promise;const out=[];for(let i=1;i<=d.numPages;i++){const pg=await d.getPage(i);const tc=await pg.getTextContent();out.push(tc.items.map(x=>x.str).join(' '));}return out},b64);
const pages={};for(const t of titles){const i=texts.findIndex((tx,ix)=>ix>2&&tx.includes('CHMK'+t.n+'X'));if(i>=0)pages[t.n]=i+1;else console.log('notfound',t.n)}
fs.writeFileSync('./pages.json',JSON.stringify(pages));console.log(JSON.stringify(pages),'total',texts.length);await b.close()})
