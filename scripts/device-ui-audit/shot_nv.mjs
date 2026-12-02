// usage: node shot_nv.mjs <outdir> <deviceId> "<Top menu>|<tab>" ...   screenshots Node View states (login.json = NMS login). Empty top = just the landing page.
import fs from 'fs'; import {spawn} from 'child_process';
const [,, out, devId, ...steps] = process.argv; const login=JSON.parse(fs.readFileSync('login.json')).data;
const port=9460+Math.floor(Math.random()*40);
const chrome=spawn(process.env.HOME+'/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',['--headless=new','--no-sandbox','--remote-debugging-port='+port,'--user-data-dir='+out+'/prof'+port,'--window-size=1500,1000','about:blank'],{stdio:'ignore'});
await new Promise(r=>setTimeout(r,2500));
const tabs=await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend={}; ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend[m.id]){pend[m.id](m);delete pend[m.id];}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method,params}));});
const ev=async(e)=>(await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true})).result.result?.value;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
await send('Page.enable'); await send('Page.navigate',{url:'http://localhost:5173/login'}); await wait(2000);
await ev(`localStorage.setItem('nms_tokens',JSON.stringify({accessToken:${JSON.stringify(login.accessToken)},refreshToken:${JSON.stringify(login.refreshToken)},expiresAt:Date.now()+3e7}));localStorage.setItem('nms_user',JSON.stringify({id:'x',username:'admin',email:'a@b.c',role:'Admin',fullName:'Admin'}));1`);
await send('Page.navigate',{url:'http://localhost:5173/v2/devices/'+devId}); await wait(9000);
const snap=async(name)=>{ await ev(`(()=>{const e=document.querySelector('.dv-root');if(e)e.scrollIntoView();window.scrollTo(0,0);return 1})()`); if(process.env.CHART){ await ev(`(()=>{const c=document.querySelector('[data-chart="${process.env.CHART}"]');if(c)c.scrollIntoView({block:'start'});return 1})()`); await wait(1500); } const s=await send('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1500,height:1000,scale:1}}); fs.writeFileSync(`${out}/${name}.png`,Buffer.from(s.result.data,'base64')); console.log(name); };
const click=(sel,txt)=>ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.textContent.replace(/[↑↓✕]/g,'').replace(/\\s+/g,' ').trim()===${JSON.stringify(txt)}); if(!e) return 'missing'; e.click(); return 'ok'})()`);
await ev(`(()=>{const t=[...document.querySelectorAll('a,button,div')].find(x=>/^Monitor$/.test(x.textContent.trim())&&false);return 1})()`);
await snap('landing');
for (const st of steps){ const [top,a2,a3]=st.split('|'); const sub=a3!==undefined?a2:null; const tab=a3!==undefined?a3:a2; if(top) await click('.dv-top-a',top); await wait(1500); if(sub){await click('.dv-sub a',sub); await wait(2500);} if(tab) { const r=await click('.dv-tab a',tab); if(r==='missing') console.log('no tab',tab);} await wait(5000); await snap((top+'_'+(sub||'')+'_'+(tab||'')).replace(/[^A-Za-z0-9]+/g,'_')); }
chrome.kill(); process.exit(0);
