'use strict';
const CACHE='djice-booth-pro13';
const CORE=['./index.html','./booth.css?v=pro13','./booth.js?v=pro13','./manifest.json','./logo.png','./booth-tools.js?v=pro8','./booth-studio.js?v=pro10','./qr.js?v=pro8','./diaporama.html','./diaporama.js?v=pro8'];
const FRAMES=Array.from({length:15},(_,i)=>'./frames/cadre'+(i+1)+'.png');
const assets=new Set([...CORE,...FRAMES,'./booth-cloud.js?v=pro10','./firebase-config.js?v=pro4'].map(x=>new URL(x,self.registration.scope).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(CORE);
  await Promise.allSettled(FRAMES.map(f=>cache.add(f)));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>k.startsWith('djice-booth-')&&k!==CACHE).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request,u=new URL(req.url);
  if(req.method!=='GET'||u.origin!==self.location.origin||!u.href.startsWith(self.registration.scope))return;
  if(req.mode==='navigate'&&(u.pathname===new URL('./',self.registration.scope).pathname||u.pathname===new URL('./index.html',self.registration.scope).pathname||u.pathname===new URL('./diaporama.html',self.registration.scope).pathname)){
    event.respondWith((async()=>{
      const route=u.pathname===new URL('./diaporama.html',self.registration.scope).pathname?'./diaporama.html':'./index.html';
      try{const response=await fetch(req);if(response.ok){const cache=await caches.open(CACHE);await cache.put(route,response.clone());}return response;}catch{const saved=await caches.match(new URL(route,self.registration.scope));return saved||Response.error();}
    })());
  }else if(assets.has(u.href)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE),saved=await cache.match(req);
      if(saved)return saved;
      const response=await fetch(req);if(response.ok)await cache.put(req,response.clone());return response;
    })());
  }
});

