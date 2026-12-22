// Keeps the form usable with no signal. Tries the network first so updates arrive, then the saved copy.
const C='sizeup-v1',A=['./','index.html','manifest.webmanifest','icon.png'];
addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(A)).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil(clients.claim()));
addEventListener('fetch',e=>{
  if(e.request.method!='GET'||new URL(e.request.url).origin!=location.origin)return;
  const net=fetch(e.request).then(r=>{if(r.ok){const k=r.clone();e.waitUntil(caches.open(C).then(c=>c.put(e.request,k)))}return r});
  const late=new Promise((_,no)=>setTimeout(no,3000));
  e.respondWith(Promise.race([net,late]).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||net)));
});
