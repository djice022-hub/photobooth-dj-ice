'use strict';
const CACHE='djice-booth-pro30';
const CORE=['./index.html','./booth.css?v=pro30','./booth.js?v=pro30','./manifest.json','./logo.png','./booth-tools.js?v=pro8','./booth-studio.js?v=pro13','./qr.js?v=pro8','./diaporama.html','./diaporama.js?v=pro8'];
const VERSION=30;
const scope=self.registration.scope;
const fresh=(path)=>new Request(new URL(path,scope),{cache:'reload'});
const pageVersion=async response=>{try{return Number((await response.clone().text()).match(/booth\.js\?v=pro(\d+)/)?.[1])||0;}catch{return 0;}};
const FRAMES=Array.from({length:15},(_,i)=>'./frames/cadre'+(i+1)+'.png');
const assets=new Set([...CORE,...FRAMES,'./booth-cloud.js?v=pro10','./firebase-config.js?v=pro4'].map(x=>new URL(x,self.registration.scope).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  const page=await fetch(fresh('./index.html?v=pro30'));
  if(!page.ok||await pageVersion(page)<VERSION)throw Error('Version du Photobooth pas encore disponible');
  await cache.addAll(CORE.filter(x=>x!=='./index.html').map(fresh));
  await cache.addAll(FRAMES.map(fresh));
  await cache.put('./index.html',page);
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
      const cache=await caches.open(CACHE),saved=await cache.match(new URL(route,scope));
      try{
        const response=await fetch(req,{cache:'no-store'});
        if(!response.ok)return saved||response;
        if(route==='./index.html'&&await pageVersion(response)<VERSION)return saved||response;
        await cache.put(route,response.clone());return response;
      }catch{return saved||Response.error();}
    })());
  }else if(assets.has(u.href)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE),saved=await cache.match(req);
      if(saved)return saved;
      const response=await fetch(req);if(response.ok)await cache.put(req,response.clone());return response;
    })());
  }
});


