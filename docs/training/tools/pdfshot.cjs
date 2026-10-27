// node pdfshot.cjs file.pdf outprefix pageList  -- renders via pdf.js from cdn inside Chrome
const L=require('./lib.cjs');const fs=require('fs');const path=require('path');
L.run(async()=>{const f=path.resolve(process.argv[2]);const out=process.argv[3];const pages=(process.argv[4]||'1').split(',').map(Number);const scale=Number(process.argv[5]||1.2);
const {b,p}=await L.launch();
const b64=fs.readFileSync(f).toString('base64');
await p.goto('http://127.0.0.1:8080/ar/login/');
await p.addScriptTag({url:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'});
await p.evaluate(()=>{pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'});
const info=await p.evaluate(async(b64)=>{const bin=atob(b64);const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);window.__doc=await pdfjsLib.getDocument({data:u}).promise;return window.__doc.numPages},b64);
console.log('pages',info);
for(const n of pages){if(n>info)continue;
 const url=await p.evaluate(async([n,s])=>{const pg=await window.__doc.getPage(n);const vp=pg.getViewport({scale:s});const c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await pg.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;return c.toDataURL('image/png')},[n,scale]);
 fs.writeFileSync(out+'-'+n+'.png',Buffer.from(url.split(',')[1],'base64'));console.log('wrote',out+'-'+n+'.png');}
await b.close()})
