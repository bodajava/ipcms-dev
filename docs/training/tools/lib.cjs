const path = require('path');
const { chromium } = require(path.join(__dirname, '../../../frontend/node_modules/.pnpm/playwright-core@1.62.1/node_modules/playwright-core'));
const OUT=path.join(__dirname,'..','images')+'/';
const BASE=process.env.IPCMS_BASE||'http://127.0.0.1:8080';
async function launch(mobile,opts){opts=opts||{};
  const b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const ctx=await b.newContext(mobile?{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,locale:'ar',...(opts.geo?{geolocation:{latitude:30.0386,longitude:31.2112},permissions:['geolocation']}:{})}:{viewport:{width:1440,height:900},deviceScaleFactor:1,locale:'ar',...(opts.geo?{geolocation:{latitude:30.0386,longitude:31.2112},permissions:['geolocation']}:{})});
  const p=await ctx.newPage();module.exports.P=p;
  p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());
  return {b,ctx,p};
}
async function login(p,email){
  await p.goto(BASE+'/ar/login/');
  await p.waitForTimeout(1200);
  await p.fill('input[type=email],input[name=email]',email);
  await p.fill('input[type=password]','ChangeMe123!');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(2500);
}
// go via sidebar link by href suffix
async function nav(p,href){
  const ok=await p.evaluate((h)=>{
    const a=[...document.querySelectorAll('a')].find(x=>{const u=x.getAttribute('href')||'';return u.replace(/\/$/,'').endsWith(h.replace(/\/$/,''))&&(h!=='/'||u==='/ar/'||u==='/ar');});
    if(a){a.click();return true}return false;},href);
  await p.waitForTimeout(1800);
  return ok;
}
// callouts: items = [{sel|text, n, side}] ; resolved in page
async function callouts(p,items){
  await p.evaluate((items)=>{
    document.querySelectorAll('.__co').forEach(e=>e.remove());
    const norm=t=>(t||'').split(String.fromCharCode(10)).join(' ').split(' ').filter(Boolean).join(' ');
    const root=()=>[...document.querySelectorAll('[role=dialog]')].pop()||document;
    const find=(it)=>{
      if(it.field){const ls=[...root().querySelectorAll('label')].filter(l=>norm(l.innerText).includes(it.field));ls.sort((a,b)=>a.innerText.length-b.innerText.length);const l=ls[it.i||0];return l&&l.parentElement}
      const scope=it.scope==='doc'?document:(it.scope?document.querySelector(it.scope):(it.sel||it.dlg===false?document:root()));
      const cand=[...scope.querySelectorAll(it.sel||'button,a,label,th,h1,h2,h3,h4,span,p,input,textarea,[role=tab],[role=combobox],[role=checkbox],td,li,div')].filter(e=>e.offsetParent!==null||e.getBoundingClientRect().width>0);
      let l=cand;
      if(it.text){const tx=e=>norm(e.innerText||e.value||'')+'|'+norm(e.placeholder)+'|'+norm(e.getAttribute('aria-label'));
        const ex=cand.filter(e=>norm(e.innerText)===it.text||norm(e.getAttribute('aria-label'))===it.text);
        l=ex.length?ex:cand.filter(e=>tx(e).includes(it.text));
        l=l.filter(e=>!(it.sel)&&true||true);
      }
      l.sort((a,b)=>{const ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();return ra.width*ra.height-rb.width*rb.height});
      return it.text&&!it.sel?l.filter(e=>e.getBoundingClientRect().width>0)[it.i||0]:l[it.i||0];
    };
    items.forEach(it=>{
      const e=find(it); if(!e){console.warn('callout miss',JSON.stringify(it));return} {const q=e.getBoundingClientRect();if(q.bottom<0||q.top>innerHeight)return}
      const r=e.getBoundingClientRect(); const sx=window.scrollX, sy=window.scrollY;
      const box=document.createElement('div');box.className='__co';
      box.style.cssText=`position:absolute;left:${r.left+sx-3}px;top:${r.top+sy-3}px;width:${r.width+6}px;height:${r.height+6}px;border:2.5px solid #dc2626;border-radius:8px;pointer-events:none;z-index:99998;box-shadow:0 0 0 2px rgba(255,255,255,.6)`;
      document.body.appendChild(box);
      const c=document.createElement('div');c.className='__co';c.textContent=it.n;
      const side=it.side||'tl';
      let x=r.left+sx-14,y=r.top+sy-14; if(side==='tr'){x=r.right+sx-10} if(side==='l'){x=r.left+sx-34;y=r.top+sy+r.height/2-12} if(side==='r'){x=r.right+sx+8;y=r.top+sy+r.height/2-12} if(side==='c'){x=r.left+sx+r.width/2-12;y=r.top+sy+r.height/2-12}
      x=Math.max(2,x);y=Math.max(2,y);
      c.style.cssText=`position:absolute;left:${x}px;top:${y}px;width:26px;height:26px;border-radius:50%;background:#dc2626;color:#fff;font:700 15px/26px Tahoma,sans-serif;text-align:center;z-index:99999;pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,.4);border:2px solid #fff`;
      document.body.appendChild(c);
    });
  },items);
}
let counter={};
async function shot(p,name,items,opts={}){
  if(items&&items.length) await callouts(p,items);
  await p.waitForTimeout(250);
  const f=OUT+name+'.png';
  await p.screenshot({path:f,fullPage:!!opts.full,clip:opts.clip});
  await p.evaluate(()=>document.querySelectorAll('.__co').forEach(e=>e.remove()));
  console.log('shot',name);
}
module.exports={launch,login,nav,callouts,shot,BASE,OUT};
module.exports.dlg=async(p)=>p.evaluate(()=>{const d=[...document.querySelectorAll('[role=dialog]')].pop();if(!d)return 'NO DIALOG';
 const f=[...d.querySelectorAll('label,input,select,textarea,button,[role=combobox],[role=tab]')].filter(e=>e.offsetParent!==null).map(e=>e.tagName[0]+':'+((e.innerText||e.placeholder||e.name||e.type||e.getAttribute('aria-label')||'').trim().replace(/\s+/g,' ').slice(0,60)));
 return (d.querySelector('h2,[role=heading]')?.innerText||'')+' || '+f.join(' | ')});
module.exports.click=async(p,text,o={})=>{const l=p.locator(o.sel||'button,a,[role=tab],[role=menuitem],[role=option]').filter({hasText:text});await l.nth(o.i||0).click();await p.waitForTimeout(o.wait||900)};

const ctl=async(p,label,kind)=>{const h=await p.evaluateHandle(([label,kind])=>{
 const root=[...document.querySelectorAll('[role=dialog]')].pop()||document;
 const ls=[...root.querySelectorAll('label')].filter(l=>l.innerText.split(String.fromCharCode(10)).join(' ').includes(label)).sort((a,b)=>a.innerText.length-b.innerText.length);
 const l=ls[0];if(!l)return null;const w=l.parentElement;
 return kind==='text'?w.querySelector('input,textarea'):(w.querySelector('[role=combobox]')||w.querySelector('button')||w.querySelector('input'));},[label,kind]);
 const e=h.asElement();if(!e)throw new Error('no control for label '+label);return e;};
module.exports.fill=async(p,label,val)=>{const e=await ctl(p,label,'text');await e.fill(String(val));};
module.exports.pick=async(p,label,opt,o={})=>{const e=await ctl(p,label,'pick');await e.click();await p.waitForTimeout(350);
 await p.locator('[role=option]').filter({hasText:opt}).nth(o.i||0).click();await p.waitForTimeout(350);};
module.exports.run=(f)=>f().catch(e=>{console.log('ERR',String(e.message).split('\n')[0]);process.exit(1)});
module.exports.dclick=async(p,text,o={})=>{await p.locator('[role=dialog]').last().locator(o.sel||'button').filter({hasText:text}).nth(o.i||0).click();await p.waitForTimeout(o.wait||900)};
module.exports.txt=(p)=>p.evaluate(()=>{const d=[...document.querySelectorAll('[role=dialog]')].pop();return (d?d.innerText:'(no dialog)').split(String.fromCharCode(10)).filter(Boolean).join(' | ').slice(0,1500)});
module.exports.toast=(p)=>p.evaluate(()=>[...document.querySelectorAll('[data-sonner-toast],[role=status],[role=alert]')].map(e=>e.innerText).join(' / '));
module.exports.dscroll=async(p,frac)=>{await p.evaluate((f)=>{const d=[...document.querySelectorAll('[role=dialog]')].pop();if(!d)return;const els=[d,...d.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+20&&['auto','scroll'].includes(getComputedStyle(e).overflowY));const e=els[els.length-1]||d;e.scrollTop=f==='end'?e.scrollHeight:e.scrollHeight*f;},frac);await p.waitForTimeout(400)};
module.exports.draw=async(p,sel)=>{const c=sel?p.locator(sel).first():p.locator('[role=dialog]').last().locator('canvas').first();await c.scrollIntoViewIfNeeded();const bb=await c.boundingBox();const x=bb.x,y=bb.y,w=bb.width,h=bb.height;await p.mouse.move(x+w*.15,y+h*.6);await p.mouse.down();for(let i=0;i<=20;i++){await p.mouse.move(x+w*(.15+i*.035),y+h*(.5+.25*Math.sin(i/2.5)),{steps:2})}await p.mouse.up();await p.waitForTimeout(300)};
module.exports.step=async(name,fn)=>{try{await fn();}catch(e){console.log('STEPFAIL',name,String(e.message).split(String.fromCharCode(10))[0].slice(0,160))}};
module.exports.esc=async(p)=>{await p.keyboard.press('Escape');await p.waitForTimeout(450)};
module.exports.main=(p,n=900)=>p.innerText('main').then(t=>t.split(String.fromCharCode(10)).filter(Boolean).join(' | ').slice(0,n));
