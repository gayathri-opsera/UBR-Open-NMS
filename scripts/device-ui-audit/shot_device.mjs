// usage: node shot_device.mjs <base-with-stok> <sysauth> <outdir> <page>...   screenshots device pages (GET only) + dumps the main content HTML
import fs from 'fs'; import {spawn} from 'child_process';
const [,, base, cookie, out, ...pages] = process.argv;
const port = 9400 + Math.floor(Math.random()*50);
const chrome = spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--ignore-certificate-errors','--remote-debugging-port='+port,'--user-data-dir='+out+'/prof'+port,'--window-size=1500,1000','about:blank'],{stdio:'ignore'});
await new Promise(r=>setTimeout(r,2500));
const tabs=await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
await send('Network.enable'); await send('Page.enable');
await send('Network.setCookie',{name:'sysauth',value:cookie,domain:new URL(base).hostname,path:'/cgi-bin/luci/',secure:true});
for (const p of pages){
  await send('Page.navigate',{url:base+'/admin/'+p}); await new Promise(r=>setTimeout(r,9000));
  const s=await send('Page.captureScreenshot',{format:'png'}); const n=p.replace(/\//g,'_');
  fs.writeFileSync(`${out}/${n}.png`,Buffer.from(s.result.data,'base64'));
  const h=await send('Runtime.evaluate',{expression:`document.querySelector('#maincontent')?document.querySelector('#maincontent').outerHTML:document.body.outerHTML`,returnByValue:true});
  fs.writeFileSync(`${out}/${n}.html`,h.result.result.value||''); console.log(p,'ok');
}
chrome.kill(); process.exit(0);
