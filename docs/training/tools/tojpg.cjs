const L=require('./lib.cjs');const fs=require('fs');
L.run(async()=>{const files=fs.readdirSync(L.OUT).filter(f=>f.endsWith('.png'));
const {b,p}=await L.launch();await p.goto('about:blank');
for(const f of files){const b64=fs.readFileSync(L.OUT+f).toString('base64');
 const out=await p.evaluate(async(b64)=>{const img=new Image();img.src='data:image/png;base64,'+b64;await img.decode();let w=img.width,h=img.height;const max=img.width>img.height?1200:800;const s=Math.min(1,max/w);w=Math.round(w*s);h=Math.round(h*s);const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,w,h);x.drawImage(img,0,0,w,h);return c.toDataURL('image/jpeg',0.85).split(',')[1]},b64);
 fs.writeFileSync(L.OUT+f.replace('.png','.jpg'),Buffer.from(out,'base64'));fs.renameSync(L.OUT+f,'../png-orig/'+f);}
console.log(files.length);await b.close()})
