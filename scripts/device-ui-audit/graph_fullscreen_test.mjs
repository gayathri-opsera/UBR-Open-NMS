// Monitor > Radio N Statistics > Graphs: every chart can be expanded to full screen. Read-only (tabs / Expand / Close / Esc only).
// usage: node graph_fullscreen_test.mjs <deviceId> <login.json> [menuItemText="Radio 1 Statistics"]
import fs from 'fs'; import os from 'os'; import {spawn} from 'child_process';
const [,, devId, loginPath, ITEM='Radio 1 Statistics'] = process.argv; const login=JSON.parse(fs.readFileSync(loginPath)).data;
const port=9600+Math.floor(Math.random()*40); const prof=fs.mkdtempSync(os.tmpdir()+'/fs-');
const chrome=spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--remote-debugging-port='+port,'--user-data-dir='+prof,'--window-size=1600,1000','about:blank'],{stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms)); await wait(2500);
const tl=await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const ws=new WebSocket(tl.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
const ev=async e=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true}); return r.result.exceptionDetails?('ERR '+(r.result.exceptionDetails.exception?.description||'')):r.result.result.value;};
let fails=0; const check=(n,ok,x='')=>{console.log((ok?'PASS ':'FAIL ')+n+(x?'  '+x:'')); if(!ok) fails++;};
await send('Page.enable'); await send('Page.navigate',{url:'http://localhost:5173/login'}); await wait(2000);
await ev(`localStorage.setItem('nms_tokens',JSON.stringify({accessToken:${JSON.stringify(login.accessToken)},refreshToken:${JSON.stringify(login.refreshToken)},expiresAt:Date.now()+3e7}));localStorage.setItem('nms_user',JSON.stringify({id:'x',username:'admin',email:'a@b.c',role:'Admin',fullName:'Admin'}));1`);
await send('Page.navigate',{url:'http://localhost:5173/v2/devices/'+devId}); await wait(7000);
await ev(`(()=>{const e=[...document.querySelectorAll('.dv-top-a')].find(x=>x.textContent.includes('Monitor')); e&&e.click(); return 1})()`); await wait(2500);
await ev(`(()=>{const e=[...document.querySelectorAll('.dv-sub-a, .dv-sub a, .dv-side a')].find(x=>x.textContent.includes(${JSON.stringify(ITEM)})); e&&e.click(); return 1})()`); await wait(2000);
await ev(`(()=>{const e=[...document.querySelectorAll('.dv-tab a')].find(x=>x.textContent.replace(/[↑↓✕]/g,'').trim()==='Graphs'); e&&e.click(); return 1})()`); await wait(5000);
const info=()=>ev(`(()=>{const f=document.querySelector('.dv-chart-full'); const r=f&&f.getBoundingClientRect(); const svg=f&&(f.querySelector('.recharts-wrapper')||f.querySelector('.dv-chart-empty')); const sr=svg&&svg.getBoundingClientRect();
 return JSON.stringify({charts:document.querySelectorAll('.dv-chart').length, btns:document.querySelectorAll('.dv-chart-expand').length, full:document.querySelectorAll('.dv-chart-full').length, w:innerWidth,h:innerHeight, rect:r&&[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)], svgH:sr&&Math.round(sr.height), svgW:sr&&Math.round(sr.width), title:f&&f.querySelector('h4').textContent, over:document.body.style.overflow, range:f&&[...f.querySelectorAll('.dv-chart-ranges button')].filter(b=>b.classList.contains('on')).map(b=>b.textContent)})})()`).then(JSON.parse);
let s=await info(); console.log(JSON.stringify(s));
check('every chart has an Expand button', s.charts>0 && s.btns===s.charts, `${s.btns}/${s.charts}`);
const normalH=await ev(`Math.round((document.querySelectorAll('.dv-chart')[1].querySelector('.recharts-wrapper, .dv-chart-empty')).getBoundingClientRect().height)`);
const rangeBefore=await ev(`[...document.querySelectorAll('.dv-chart')[1].querySelectorAll('.dv-chart-ranges button')].filter(b=>b.classList.contains('on')).map(b=>b.textContent).join()`);
await ev(`document.querySelectorAll('.dv-chart-expand')[1].click()`); await wait(1200); s=await info(); console.log(JSON.stringify(s));
check('expanding chart #2 makes exactly that chart full screen', s.full===1 && s.rect && s.rect[0]===0 && s.rect[1]===0 && s.rect[2]===s.w && s.rect[3]===s.h, JSON.stringify(s.rect));
check('the graph itself is larger than in the grid', s.svgH>normalH+60 && s.svgW>900, `${normalH}px -> ${s.svgH}px, width ${s.svgW}`);
check('page scroll is locked while open', s.over==='hidden');
check('range selection is kept', s.range.join()===rangeBefore, rangeBefore);
await ev(`(()=>{const b=[...document.querySelectorAll('.dv-chart-full .dv-chart-ranges button')].find(x=>!x.classList.contains('on')&&/Week|Month/.test(x.textContent)); b&&b.click(); return 1})()`); await wait(1500); s=await info();
check('a range can be changed inside full screen', s.full===1 && s.range.join()!==rangeBefore, s.range.join());
if(process.env.SHOT){const r=await send('Page.captureScreenshot',{format:'png'}); fs.writeFileSync(process.env.SHOT,Buffer.from(r.result.data,'base64'));}
await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await wait(600); s=await info();
check('Esc closes it, page scroll comes back', s.full===0 && s.over!=='hidden');
await ev(`document.querySelectorAll('.dv-chart-expand')[0].click()`); await wait(800); await ev(`document.querySelector('.dv-chart-full .dv-chart-expand').click()`); await wait(600); s=await info();
check('the Close button closes it', s.full===0);
chrome.kill(); console.log(fails?`${fails} FAILED`:'ALL PASSED'); process.exit(fails?1:0);
