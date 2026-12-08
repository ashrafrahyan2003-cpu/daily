const V='daily-v1';
const SHELL=['./','./index.html','./supabase.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>![V,'daily-img','daily-font'].includes(k)).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
  if(u.pathname.includes('/storage/v1/object/sign/')){
    e.respondWith(caches.open('daily-img').then(async c=>{const key=u.origin+u.pathname;const hit=await c.match(key);if(hit)return hit;const res=await fetch(r);if(res.ok)c.put(key,res.clone());return res}));return;
  }
  if(u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com'){
    e.respondWith(caches.open('daily-font').then(async c=>(await c.match(r))||fetch(r).then(res=>{c.put(r,res.clone());return res})));return;
  }
  if(u.origin===location.origin){
    e.respondWith(fetch(r).then(res=>{const cl=res.clone();caches.open(V).then(c=>c.put(r,cl));return res}).catch(()=>caches.match(r).then(m=>m||caches.match('./index.html'))));
  }
});
