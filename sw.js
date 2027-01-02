const V='daily-v19';
const SHELL=['./','./index.html','./calendar.html','./recovery.js','./planning.js','./supabase.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>/^daily-v\d+$/.test(k)&&k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
  const photo=u.pathname.match(/^\/storage\/v1\/object\/sign\/photos\/([\w-]+)\/[\w.-]+$/);
  if(u.origin==='https://hbeniuwbbnxrhasfygns.supabase.co'&&photo&&u.searchParams.has('token')){
    e.respondWith(displayPhoto(r,u,photo[1]));return;
  }
  if(u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com'){
    e.respondWith(caches.open('daily-font').then(async c=>(await c.match(r))||fetch(r).then(res=>{c.put(r,res.clone());return res})));return;
  }
  if(u.origin===location.origin){
    e.respondWith(fetch(r).then(res=>{const cl=res.clone();caches.open(V).then(c=>c.put(r,cl));return res}).catch(()=>caches.match(r).then(m=>m||caches.match('./index.html'))));
  }
});

// Each upload has an immutable path under its Daily user ID. Never cache Drive
// originals or use the rotating signed query string as a second copy of a photo.
async function displayPhoto(request,url,user){
  const key=url.origin+url.pathname;
  let cache;
  try{
    cache=await caches.open('daily-img');
    const hit=await cache.match(key);
    if(hit)return hit;
  }catch{}
  const res=await fetch(request);
  if(res.ok&&cache){
    try{
      await cache.put(key,res.clone());
      const prefix=url.origin+'/storage/v1/object/sign/photos/'+user+'/';
      const entries=(await cache.keys()).filter(k=>k.url.startsWith(prefix));
      for(const old of entries.slice(0,-60))await cache.delete(old);
    }catch{} // A full cache must not break online viewing.
  }
  return res;
}
