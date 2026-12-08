// Finds controls whose look changes when they take focus (a global `input:focus` rule in v2-premium.css repaints every input).
// For each tab of a device's Node View, each distinct control (by tag/type/class/checked) is focused programmatically and its
// computed border / background / shadow / outline compared with the resting look. Read-only: nothing is clicked, typed or changed.
// usage: node focus_style_audit.mjs <deviceId> <login.json>
import fs from 'fs'; import os from 'os'; import {spawn} from 'child_process';
const [,, devId, loginPath] = process.argv; const login=JSON.parse(fs.readFileSync(loginPath)).data; const port=9900+Math.floor(Math.random()*40);
const chrome=spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--remote-debugging-port='+port,'--user-data-dir='+fs.mkdtempSync(os.tmpdir()+'/f-'),'--window-size=1700,1300','about:blank'],{stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms)); await wait(2500);
const tl=await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const ws=new WebSocket(tl.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
const ev=async e=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true}); return r.result.exceptionDetails?'ERR '+r.result.exceptionDetails.exception?.description:r.result.result.value;};
await send('Page.enable'); await send('Emulation.setFocusEmulationEnabled',{enabled:true}); await send('Page.navigate',{url:'http://localhost:5173/login'}); await wait(2000);
await ev(`localStorage.setItem('nms_tokens',JSON.stringify({accessToken:${JSON.stringify(login.accessToken)},refreshToken:${JSON.stringify(login.refreshToken)},expiresAt:Date.now()+3e7}));localStorage.setItem('nms_user',JSON.stringify({id:'x',username:'admin',email:'a@b.c',role:'Admin',fullName:'Admin'}));1`);
await send('Page.navigate',{url:'http://localhost:5173/v2/devices/'+devId}); await wait(7000);
const AUDIT=`(()=>{const P=['borderTopColor','backgroundColor','boxShadow','outlineStyle','color'];const seen=new Set(),out=[];
 const sig=e=>e.tagName+'|'+(e.type||'')+'|'+(e.className||'').toString().replace(/\\bsel\\b/,'')+'|'+(e.checked?'on':'off')+'|'+(e.closest('.column-menu')?'menu':'')+(e.closest('.dv-chart-params')?'params':'');
 const els=[...document.querySelectorAll('.dv-root input:not([type=hidden]), .dv-root select, .dv-root textarea, .dv-root button')].filter(e=>e.offsetParent!==null&&!e.disabled);
 for(const e of els){const s=sig(e); if(seen.has(s)) continue; seen.add(s);
  const a=getComputedStyle(e); const before=Object.fromEntries(P.map(k=>[k,a[k]]));
  e.focus(); const b=getComputedStyle(e); const after=Object.fromEntries(P.map(k=>[k,b[k]])); e.blur();
  const diff=P.filter(k=>before[k]!==after[k]).map(k=>k+': '+before[k].slice(0,34)+' -> '+after[k].slice(0,34));
  if(diff.length) out.push({sig:s, text:(e.textContent||e.value||'').trim().slice(0,18), diff});}
 window.__n=(window.__n||0)+els.length; return JSON.stringify(out)})()`;
const clickTop=t=>ev(`(()=>{const e=[...document.querySelectorAll('.dv-top-a')].find(x=>x.textContent.includes(${JSON.stringify(t)})); e&&e.click(); return 1})()`);
const tops=JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.dv-top-a')].map(e=>e.textContent.replace(/\\s+/g,' ').trim()))`));
const all=new Map();
for (const top of tops) {
  await clickTop(top); await wait(2000);
  const subs=JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.dv-sub-a, .dv-sub a, .dv-side a')].map(e=>e.textContent.replace(/\\s+/g,' ').trim()))`));
  for (const sub of (subs.length?subs:[null])) {
    if (sub) { await ev(`(()=>{const e=[...document.querySelectorAll('.dv-sub-a, .dv-sub a, .dv-side a')].find(x=>x.textContent.replace(/\\s+/g,' ').trim()===${JSON.stringify(sub)}); e&&e.click(); return 1})()`); await wait(1500); }
    const tabs=JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.dv-tab a')].map(a=>a.textContent.replace(/[↑↓✕]/g,'').replace(/\\s+/g,' ').trim()))`));
    for (let ti=0; ti<Math.max(tabs.length,1); ti++) {
      if (tabs.length) { await ev(`(()=>{[...document.querySelectorAll('.dv-tab a')][${ti}].click(); return 1})()`); await wait(2200); }
      const r=JSON.parse(await ev(AUDIT)); const where=`${top} > ${sub||'-'} > ${tabs[ti]||'-'}`;
      for (const x of r) { const k=x.sig; if(!all.has(k)) all.set(k,{x,where:[]}); all.get(k).where.push(where); }
    }
  }
}
for (const {x,where} of all.values()) { console.log('\\n'+x.sig+'  "'+x.text+'"'); x.diff.forEach(d=>console.log('    '+d)); console.log('    seen on: '+where.slice(0,4).join(' | ')+(where.length>4?` (+${where.length-4})`:'')); }
console.log('\\n'+all.size+' control kinds change their look on focus; controls looked at: '+await ev('window.__n')+' (last page), tabs visited: '+tops.length+' top items');
chrome.kill(); process.exit(0);
