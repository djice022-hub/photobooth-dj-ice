'use strict';
(()=>{
 const $=id=>document.getElementById(id),token=location.hash.slice(1);
 if(!/^[A-Za-z0-9_-]{20,80}$/.test(token)||!('BroadcastChannel' in window)){$('slide-status').textContent='Ouvrez le diaporama depuis l’administration de la borne.';return;}
 const channel=new BroadcastChannel('djice-slide-'+token);
 let last=Date.now();
 channel.onmessage=({data})=>{
   if(!data||typeof data!=='object')return;
   if(data.type==='stop'){$('slide-image').hidden=true;$('slide-image').removeAttribute('src');$('slide-caption').hidden=true;$('slide-empty').hidden=false;$('slide-status').textContent='Diaporama arrêté.';channel.close();return;}
   if(data.type!=='slide')return;last=Date.now();
   const valid=typeof data.image==='string'&&data.image.length<=650000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data.image);
   $('slide-title').textContent=String(data.name||'DJ ICE').slice(0,80);$('slide-caption').textContent=$('slide-title').textContent;
   $('slide-caption').hidden=!valid;$('slide-image').hidden=!valid;$('slide-empty').hidden=valid;
   if(valid){if($('slide-image').src!==data.image)$('slide-image').src=data.image;}else{$('slide-image').removeAttribute('src');$('slide-status').textContent='Les premières photos apparaîtront ici.';}
 };
 channel.postMessage({type:'ready'});const watchdog=setInterval(()=>{if(Date.now()-last>18000){$('slide-image').hidden=true;$('slide-image').removeAttribute('src');$('slide-caption').hidden=true;$('slide-empty').hidden=false;$('slide-status').textContent='Connexion à la borne perdue.';}},3000);
 $('slide-fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen?.().catch(()=>{});};
 window.addEventListener('pagehide',()=>{clearInterval(watchdog);channel.close();});
})();
