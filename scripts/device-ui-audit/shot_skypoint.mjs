// usage: node shot_skypoint.mjs <outdir> <nodeId> [tab-text ...]  Skypoint node view (read-only: login, open node, click tabs only). SKYPOINT_USER/PASS env.
import fs from 'fs'; import {spawn} from 'child_process';
const [,, out, nodeId, ...tabs] = process.argv; const B='http://10.0.150.114:8980/skypoint';
const port = 9450 + Math.floor(Math.random()*40);
const chrome = spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--remote-debugging-port='+port,'--user-data-dir='+out+'/prof'+port,'--window-size=1600,1000','about:blank'],{stdio:'ignore'});
await new Promise(r=>setTimeout(r,2500));
const t=await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws=new WebSocket(t.find(x=>x.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
const ev=async x=>(await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true})).result?.result?.value;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const shot=async n=>{const s=await send('Page.captureScreenshot',{format:'png'}); if(s.result) fs.writeFileSync(`${out}/${n}.png`,Buffer.from(s.result.data,'base64'));};
await send('Page.enable');
await send('Page.navigate',{url:B+'/login.jsp'}); await wait(3000);
await ev(`document.getElementById('input_j_username').value='${process.env.SKYPOINT_USER||'admin'}';document.getElementById('input_j_password').value='${process.env.SKYPOINT_PASS||'admin'}';document.getElementById('loginForm').submit()`); await wait(6000);
await send('Page.navigate',{url:B+'/index.html#/app/home'}); await wait(5000);
console.log(await ev(`(function(){var i=angular.element(document.body).injector();i.get('$state').go('app.bonsainode',{nodeId:${nodeId},lastView:'app.home'});return 'go'})()`)); await wait(8000);
await shot('node');
console.log('tabs:', JSON.stringify(await ev(`[...document.querySelectorAll('a,li,button,md-tab-item')].map(e=>(e.innerText||'').trim()).filter(x=>x&&x.length<30).slice(0,80)`)));
for (const tx of tabs){ 
  const ok=await ev(`(function(){var c=[...document.querySelectorAll('a,li,button,md-tab-item,span,div,strong')].filter(e=>(e.textContent||'').replace(/\\s+/g,' ').trim()===${JSON.stringify(tx)}&&e.children.length<2);var e=c.find(x=>x.getClientRects().length>0);if(!e)return 'none of '+c.length;e.click();return 'clicked '+e.tagName})()`);
  console.log(tx, ok); await wait(7000); await shot(tx.replace(/\W+/g,'_'));
}
if (process.env.SCROLL){
  const info=await ev(`(function(){var c=[...document.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+200&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];window.__sc=c;return c?{tag:c.tagName,cls:c.className,sh:c.scrollHeight,ch:c.clientHeight}:null})()`);
  console.log('scroller',JSON.stringify(info));
  const sh=info?info.sh:1000, ch=info?info.ch:800;
  for(let y=0,i=0;y<sh;y+=ch-100,i++){ await ev(`window.__sc&&(window.__sc.scrollTop=${y})`); await wait(1500); await shot('scroll_'+i); }
  console.log('charts', JSON.stringify(await ev(`[...document.querySelectorAll('canvas')].map(c=>({id:c.id,cls:c.className,w:c.width,h:c.height,prev:(c.parentElement.innerText||'').trim().slice(0,120)}))`)));
}
chrome.kill(); process.exit(0);
