// WARNING: never pass @sel=… — changing a dropdown can SAVE to the device (IP Address Type does). The option is disabled below.
// usage: node crawl_tabs.mjs <base-with-stok> <sysauth> <outdir> <page>[@sel=val,...] ...   GET-only crawl of device pages: every tab is clicked, its
// fields (label, control, options, value, visibility) are dumped to <outdir>/<page>.json and a screenshot is taken. <page>@... also picks values in
// dropdowns (client-side only — nothing is saved) to reveal the fields shown per mode. Save / Apply / Delete / Test are never clicked.
import fs from 'fs'; import {spawn} from 'child_process';
const [,, base, cookie, out, ...pages] = process.argv;
const port = 9400 + Math.floor(Math.random()*50);
const chrome = spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--ignore-certificate-errors','--remote-debugging-port='+port,'--user-data-dir='+out+'/prof'+port,'--window-size=1500,1400','about:blank'],{stdio:'ignore'});
await new Promise(r=>setTimeout(r,2500));
const tabs=await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
const ev=async(e)=>(await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true})).result.result?.value;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
await send('Network.enable'); await send('Page.enable');
await send('Network.setCookie',{name:'sysauth',value:cookie,domain:new URL(base).hostname,path:'/cgi-bin/luci/',secure:true});
const DUMP=`(()=>{const m=document.querySelector('#maincontent')||document.body;const vis=e=>!!(e.offsetWidth||e.offsetHeight);
const rows=[];m.querySelectorAll('input,select,textarea,button,label,h1,h2,h3,h4,th,td,.cbi-section-descr,legend,p,li').forEach(e=>{if(!vis(e))return;const t=e.tagName.toLowerCase();
if(['label','h1','h2','h3','h4','th','legend','p','li','td'].includes(t)){const x=e.innerText.trim().replace(/\\s+/g,' ');if(x&&x.length<300&&!e.querySelector('input,select,table'))rows.push({k:t,text:x});}
else if(t==='select')rows.push({k:'select',name:e.name||e.id,value:e.options[e.selectedIndex]?.text,options:[...e.options].map(o=>o.value+'='+o.text)});
else if(t==='button'||(t==='input'&&['button','submit'].includes(e.type)))rows.push({k:'button',text:(e.value||e.innerText||'').trim()});
else rows.push({k:t,type:e.type,name:e.name||e.id,value:e.type==='checkbox'?e.checked:e.value});});return rows;})()`;
const snap=async(n)=>{const s=await send('Page.captureScreenshot',{format:'png'}); if(s.result) fs.writeFileSync(`${out}/${n}.png`,Buffer.from(s.result.data,'base64'));};
for (const spec of pages){
  const [p,sels]=spec.split('@'); const n=p.replace(/\//g,'_'); const res={};
  await send('Page.navigate',{url:base+'/admin/'+p}); await wait(8000);
  const tabNames=await ev(`[...document.querySelectorAll('ul.cbi-tabmenu li')].map(l=>l.innerText.trim())`)||[];
  const list=tabNames.length?tabNames:['(page)'];
  for (const tn of list){
    if(tabNames.length){ await ev(`(()=>{const l=[...document.querySelectorAll('ul.cbi-tabmenu li')].find(x=>x.innerText.trim()===${JSON.stringify(tn)});const a=l.querySelector('a');(a||l).click();return 1})()`); await wait(5000); }
    res[tn]={base:await ev(DUMP)}; await snap(`${n}__${tn.replace(/\W+/g,'_')}`);
    if(false&&sels){ for(const sel of sels.split(',')){ const [name,val]=sel.split('='); // client-side pick only
      const opts=await ev(`(()=>{const s=document.querySelector('[name="${name}"],#${name}')||[...document.querySelectorAll('select')].find(x=>x.name.endsWith(${JSON.stringify(name)}));return s?[...s.options].map(o=>o.value+'='+o.text):null})()`);
      res[tn]['opts_'+name]=opts;
      for(const o of (opts||[])){ const v=o.split('=')[0]; if(val&&val!=='*'&&v!==val) continue;
        await ev(`(()=>{const s=document.querySelector('[name="${name}"],#${name}')||[...document.querySelectorAll('select')].find(x=>x.name.endsWith(${JSON.stringify(name)}));s.value=${JSON.stringify(v)};s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await wait(1200);
        res[tn][name+'='+o]=await ev(DUMP); await snap(`${n}__${tn.replace(/\W+/g,'_')}__${name}_${v}`.replace(/[^A-Za-z0-9_]/g,'_')); } } }
  }
  fs.writeFileSync(`${out}/${n}.json`,JSON.stringify(res,null,1)); console.log(p,'ok',list.join('|'));
}
chrome.kill(); process.exit(0);
