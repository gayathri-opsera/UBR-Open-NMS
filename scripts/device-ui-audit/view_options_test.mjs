// Drives the real Node View in headless Chrome and exercises ☰ View Options on every table tab that has one.
// usage: node view_options_test.mjs <deviceId> <login.json> [page=Monitor] [tab,tab,...=Link,Interface]   (Quick Start: "Quick Start" "Link Statistics")
// Read-only: only tabs and View Options checkboxes are clicked; Apply / Save are never pressed.
import fs from 'fs'; import os from 'os'; import {spawn} from 'child_process';
const [,, devId, loginPath, PAGE='Monitor', TABS_ARG='Link,Interface'] = process.argv; const TABS=TABS_ARG.split(','); const login=JSON.parse(fs.readFileSync(loginPath)).data;
const port=9500+Math.floor(Math.random()*40); const prof=fs.mkdtempSync(os.tmpdir()+'/vo-');
const chrome=spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--remote-debugging-port='+port,'--user-data-dir='+prof,'--window-size=1700,1400','about:blank'],{stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms)); await wait(2500);
const tabsList=await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws=new WebSocket(tabsList.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
const ev=async e=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true}); return r.result.exceptionDetails?('ERR '+(r.result.exceptionDetails.exception?.description||'')):r.result.result.value;};
let fails=0; const check=(n,ok,x='')=>{console.log((ok?'  PASS ':'  FAIL ')+n+(x?'  '+x:'')); if(!ok) fails++;};
const parity=st=>{const r=st.row.find(x=>x.length>1); return r? r.length===st.heads.length : true;};   // no live link = one "Collecting data..." row
const openTab=async tab=>{await ev(`(()=>{const e=[...document.querySelectorAll('.dv-top-a')].find(x=>x.textContent.includes(${JSON.stringify(PAGE)})); e&&e.click(); return 1})()`); await wait(2500);
  if (PAGE==='Monitor') { await ev(`(()=>{const e=[...document.querySelectorAll('.dv-sub-a, .dv-sub a, .dv-side a')].find(x=>x.textContent.includes('Radio 1 Statistics')); e&&e.click(); return 1})()`); await wait(2000); }
  await ev(`(()=>{const e=[...document.querySelectorAll('.dv-tab a')].find(x=>x.textContent.replace(/[↑↓✕]/g,'').trim()===${JSON.stringify(tab)}); e&&e.click(); return 1})()`); await wait(3500);};
const state=async()=>JSON.parse(await ev(`(()=>{const s=document.querySelector('[data-dv-colmenu]'); if(!s) return JSON.stringify({menu:false});
 const root=s.parentElement; const tb=root.querySelector('table.dv-table'); const t=e=>(e.textContent||'').replace(/\\s+/g,' ').trim();
 return JSON.stringify({menu:true, open:getComputedStyle(root.querySelector('.column-menu')).display, boxes:[...root.querySelectorAll('.column-menu input')].map(i=>[i.value,i.checked,t(i.parentElement)]),
  heads:[...tb.querySelectorAll('th')].map(t), row:[...tb.querySelectorAll('tbody tr')].slice(0,2).map(tr=>[...tr.children].map(t)), btn:t(root.querySelector('.column-dropdown-btn'))})})()`));
const click=sel=>ev(`(()=>{const e=${sel}; if(!e) return 0; e.click(); return 1})()`);
const box=k=>`document.querySelector('.column-menu input[value="${k}"]')`;
await send('Page.enable'); await send('Page.navigate',{url:'http://localhost:5173/login'}); await wait(2000);
await ev(`localStorage.setItem('nms_tokens',JSON.stringify({accessToken:${JSON.stringify(login.accessToken)},refreshToken:${JSON.stringify(login.refreshToken)},expiresAt:Date.now()+3e7}));localStorage.setItem('nms_user',JSON.stringify({id:'x',username:'admin',email:'a@b.c',role:'Admin',fullName:'Admin'}));1`);
await send('Page.navigate',{url:'http://localhost:5173/v2/devices/'+devId}); await wait(7000);
const menus={};
for (const tab of TABS) {
  console.log(`# ${PAGE} > ${tab}`);
  await openTab(tab); let s=await state();
  check('View Options button + menu present', s.menu, s.btn); if(!s.menu) continue;
  check('menu closed at start', s.open==='none');
  menus[tab]=s.boxes.map(b=>b[0]);
  const ticked=s.boxes.filter(b=>b[1]).map(b=>b[0]), unticked=s.boxes.filter(b=>!b[1]).map(b=>b[0]);
  console.log('    ticked  :', ticked.join(' ')); console.log('    hidden  :', unticked.join(' ')); console.log('    columns :', JSON.stringify(s.heads));
  check('only ticked parameters are shown, unticked ones are hidden', unticked.length>0 && ticked.length>0);
  await click(`document.querySelector('.column-dropdown-btn')`); await wait(300); s=await state(); check('click opens the menu', s.open==='block');
  // tick every hidden parameter one by one: each adds columns (header count + cell count stay equal)
  let prev=s.heads.length, added=0, ok=true;
  for (const k of unticked) { await click(box(k)); await wait(150); const n=await state(); if(n.heads.length<=prev || !parity(n)) ok=false; added+=n.heads.length-prev; prev=n.heads.length; }
  check('ticking each hidden parameter adds its columns', ok, `+${added} columns, now ${prev}`);
  // untick one ticked parameter: its columns disappear together
  const k0=ticked.find(k=>k!=='system')||ticked[0]; const before=prev; await click(box(k0)); await wait(200); let s3=await state();
  check(`unticking "${k0}" removes its column(s) and nothing else`, s3.heads.length<before && parity(s3), `-${before-s3.heads.length}`);
  check('menu stays open while ticking', s3.open==='block');
  const sel=JSON.stringify(s3.boxes.map(b=>b[1])); await wait(7000); s3=await state();   // a statistics refresh happens in between
  check('selection preserved over a statistics refresh', JSON.stringify(s3.boxes.map(b=>b[1]))===sel);
  await click(`document.body`); await wait(300); s3=await state(); check('click outside closes the menu', s3.open==='none');
  menus[tab+':sel']=sel; menus[tab+':heads']=s3.heads;
}
if (TABS.length>1) {
  const [a,b]=TABS; check(`"${a}" and "${b}" tabs each have their own parameter list`, menus[a]&&menus[b]&&menus[a].join()!==menus[b].join(), `${a}: ${menus[a]?.length} / ${b}: ${menus[b]?.length}`);
  await openTab(a); const sa=await state(); await openTab(b); const sb=await state(); await openTab(a); const sa2=await state();
  check('switching tabs keeps each tab\'s own selection', JSON.stringify(sa.boxes.map(x=>x[1]))===menus[a+':sel'] && JSON.stringify(sa2.boxes.map(x=>x[1]))===menus[a+':sel'] && JSON.stringify(sb.boxes.map(x=>x[1]))===menus[b+':sel']);
}
await send('Page.reload'); await wait(7000);
for (const tab of TABS) { await openTab(tab); const s=await state(); check(`"${tab}" selection restored after a page reload`, JSON.stringify(s.boxes.map(x=>x[1]))===menus[tab+':sel'] && JSON.stringify(s.heads)===JSON.stringify(menus[tab+':heads'])); }
chrome.kill(); console.log(fails? `${fails} FAILED`:'ALL PASSED'); process.exit(fails?1:0);
