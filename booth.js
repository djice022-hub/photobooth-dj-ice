'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const DB_NAME='djice-photobooth-pro',DB_VERSION=1, LEGACY='legacy', MAX_JPEG=650000;
  const BUILT_IN_NAMES=['Art déco or et bleu','Soirée tropicale','Fête multicolore','Bonne retraite','Anniversaire néon','Départ en retraite','Mariage végétal','Noël argenté','Noël traditionnel','Anniversaire ballons','Anniversaire festif','Mariage floral','Anniversaire or','Anniversaire tropical','Anniversaire violet'];
  const BUILTIN=BUILT_IN_NAMES.map((name,i)=>({id:'cadre'+(i+1),name,src:'frames/cadre'+(i+1)+'.png',builtin:true}));
  const FILTERS={color:{label:'Couleur',css:'none'},mono:{label:'Noir et blanc',css:'grayscale(1)'},sepia:{label:'Sépia',css:'sepia(.9)'}};
  const DEFAULTS={countdown:3,preview:15,mirror:true,flash:true,cameraId:''};
  let db, prefs={...DEFAULTS}, events=[], activeEvent=null, customFrames=[], localPhotos=[], cloudPhotos=[], selectedFrame=null, filter='color', activeStream=null, cameraGeneration=0;
  let state='idle',captureTimer=null,returnTimer=null,currentPhoto=null,adminOpen=false,unlocked=false,localCredential=null,cloud=null,cloudPreparing=null,cloudBusy=false,cloudLoadFailed=false,cloudSession=false,cloudUnsub=null,syncBusy=false,syncAgain=false,cloudWatchError=false,failedLogins=0,nextAttempt=0,adminEpoch=0, galleryShown=48;
  let sequence=null;
  const online=()=>navigator.onLine!==false;
  const msg=s=>$('notice').textContent=s;
  const amsg=s=>$('admin-message').textContent=s;
  const uuid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const isImage=s=>typeof s==='string'&&s.length<=1100000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);
  function openDB(){
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open(DB_NAME,DB_VERSION);
      r.onupgradeneeded=()=>{const d=r.result;for(const name of ['photos','events','frames','config'])if(!d.objectStoreNames.contains(name))d.createObjectStore(name,{keyPath:'id'});};
      r.onsuccess=()=>{const d=r.result;d.onversionchange=()=>d.close();resolve(d);};r.onerror=()=>reject(r.error);
      r.onblocked=()=>reject(Error('Fermez les autres onglets Photobooth.'));
    });
  }
  function tx(store,mode,operation){
    return new Promise((resolve,reject)=>{
      if(!db){reject(Error('Stockage local indisponible'));return;}
      let result;const t=db.transaction(store,mode),s=t.objectStore(store);
      try{const req=operation(s);if(req)req.onsuccess=()=>result=req.result;}catch(e){reject(e);return;}
      t.oncomplete=()=>resolve(result);t.onabort=()=>reject(t.error||Error('Transaction interrompue'));t.onerror=()=>reject(t.error||Error('Transaction impossible'));
    });
  }
  const get=(s,id)=>tx(s,'readonly',x=>x.get(id)),all=s=>tx(s,'readonly',x=>x.getAll()),put=(s,v)=>tx(s,'readwrite',x=>x.put(v)),remove=(s,id)=>tx(s,'readwrite',x=>x.delete(id));
  async function config(id,value){await put('config',{id,value});}
  function safePrefs(v){return {countdown:[3,5,10].includes(v?.countdown)?v.countdown:3,preview:[10,15,30].includes(v?.preview)?v.preview:15,mirror:typeof v?.mirror==='boolean'?v.mirror:true,flash:typeof v?.flash==='boolean'?v.flash:true,cameraId:typeof v?.cameraId==='string'?v.cameraId:''};}
  async function hashCode(code,salt){
    const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(code),'PBKDF2',false,['deriveBits']);
    const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new Uint8Array(salt),iterations:210000,hash:'SHA-256'},material,256);
    return Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function setCode(code){
    const salt=Array.from(crypto.getRandomValues(new Uint8Array(16)));
    const credential={salt,hash:await hashCode(code,salt)};
    await config('credential',credential);localCredential=credential;
  }
  async function readLocal(){
    localPhotos=(await all('photos')).filter(p=>p&&isImage(p.image)&&typeof p.id==='string');
    events=(await all('events')).filter(e=>e&&typeof e.id==='string'&&typeof e.name==='string');
    customFrames=(await all('frames')).filter(f=>f&&typeof f.id==='string'&&typeof f.name==='string'&&typeof f.src==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(f.src));
    activeEvent=events.find(e=>e.id===activeEvent?.id)||events[0]||null;
    updateHeader();
  }
  async function createEvent(name){
    const item={id:uuid(),name:name.trim(),createdAt:Date.now()};
    await put('events',item);await config('activeEvent',item.id);activeEvent=item;await readLocal();return item;
  }
  function eventOptions(event=activeEvent){
    const v=event?.options||{};
    return {mode:[1,3,4].includes(v.mode)?v.mode:1,
      caption:typeof v.caption==='string'?v.caption.trim().slice(0,60):'',
      date:typeof v.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v.date)?v.date:'',
      logo:typeof v.logo==='string'&&v.logo.length<=500000&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v.logo)?v.logo:'',
      hiddenFrames:Array.isArray(v.hiddenFrames)?v.hiddenFrames.filter(x=>typeof x==='string').slice(0,100):[]};
  }
  function visibleFrames(){const hidden=new Set(eventOptions().hiddenFrames);return [...BUILTIN,...customFrames].filter(f=>!hidden.has(f.id));}
  function eventAppearance(){
    if(selectedFrame&&!visibleFrames().some(f=>f.id===selectedFrame.id))setFrame(null);else if(selectedFrame)setFrame(selectedFrame);else renderFrames();
    const mode=eventOptions().mode;
    $('capture-label').textContent=mode===1?'Prendre une photo':'Prendre '+mode+' photos';
    $('capture-mode').textContent=mode===1?'Mode classique · 1 photo':'Mode photomaton · '+mode+' prises';
    $('frame-hint').textContent=mode===1?'Un cadre pour votre souvenir.':'Le cadre sera appliqué au montage final.';
    updateCapture();
  }
  async function saveEventOptions(options,id,epoch){
    ensureAdmin();if(adminEpoch!==epoch||activeEvent?.id!==id)throw Error('Événement modifié. Réessayez.');
    const item=await get('events',id);
    ensureAdmin();if(!item||adminEpoch!==epoch||activeEvent?.id!==id)throw Error('Événement modifié. Réessayez.');
    await put('events',{...item,options:{...eventOptions(item),...options}});
    await readLocal();eventAppearance();
  }
  function updateHeader(){
    $('event-title').textContent=activeEvent?.name||'Photobooth DJ ICE';
    const count=localPhotos.filter(p=>p.eventId===activeEvent?.id).length;
    $('photo-count').textContent=count+' photo'+(count===1?'':'s');
    $('network-status').textContent=cloudSession?(online()?'Sauvegarde en ligne':'Hors connexion — local'):(online()?'Mode local':'Hors connexion');
    $('network-status').classList.toggle('online',cloudSession&&online());
    $('session-hint').textContent=cloudSession?'Enregistrement local + synchronisation':'Les photos sont conservées sur cette borne.';
  }
  function showDialog(id){const d=$(id);if(!d.open)d.showModal();}
  function closeDialog(id){const d=$(id);if(d.open)d.close();}
  function isAdmin(){return unlocked&&$('admin-dialog').open;}
  function ensureAdmin(){if(!isAdmin())throw Error('Administration verrouillée');}
  function safeError(e){return e?.name==='QuotaExceededError'?'Stockage de la borne plein. Téléchargez et archivez vos photos.':'Action impossible. Vérifiez le stockage ou la connexion et réessayez.';}
  function frameById(id){return [...BUILTIN,...customFrames].find(x=>x.id===id)||null;}
  function setFrame(item){
    selectedFrame=item;const img=$('frame');
    img.hidden=!item||!activeStream||state==='result'||eventOptions().mode!==1;
    if(item)img.src=item.src;else img.removeAttribute('src');
    $('selected-frame-name').textContent=item?.name||'Sans cadre';renderFrames();
  }
  function renderFrames(){
    const grid=$('frame-grid');grid.replaceChildren();
    for(const item of [null,...visibleFrames()]){
      const button=document.createElement('button');button.type='button';button.className='frame-card'+((item?.id||null)===(selectedFrame?.id||null)?' active':'');button.setAttribute('aria-pressed',String((item?.id||null)===(selectedFrame?.id||null)));
      const pre=document.createElement('div');pre.className='preview';
      if(item){const im=document.createElement('img');im.alt='';im.src=item.src;im.loading='lazy';im.onerror=()=>{pre.replaceChildren(document.createTextNode('Cadre indisponible'));};pre.append(im);}else pre.textContent='Sans cadre';
      const span=document.createElement('span');span.textContent=item?.name||'Aucun cadre';button.append(pre,span);
      button.onclick=()=>{if(state==='countdown'||state==='saving')return;setFrame(item);closeDialog('frames-dialog');};grid.append(button);
    }
  }
  function applyFilter(k){filter=FILTERS[k]?k:'color';$('webcam').style.filter=FILTERS[filter].css;$('selected-filter-name').textContent=FILTERS[filter].label;}
  function renderFilters(){
    const grid=$('filter-grid');grid.replaceChildren();
    for(const [k,v] of Object.entries(FILTERS)){
      const b=document.createElement('button');b.type='button';b.className='filter-card'+(k===filter?' active':'');b.setAttribute('aria-pressed',String(k===filter));
      const swatch=document.createElement('span');swatch.className='filter-swatch';swatch.style.filter=v.css;const label=document.createElement('span');label.textContent=v.label;b.append(swatch,label);
      b.onclick=()=>{if(state==='countdown'||state==='saving')return;applyFilter(k);renderFilters();closeDialog('filters-dialog');};grid.append(b);
    }
  }
  function updateCapture(){
    $('cancel-sequence').hidden=state!=='countdown'||!sequence;
    $('capture-progress').hidden=!sequence||sequence.options.mode===1||!['countdown','saving'].includes(state);
    $('capture').disabled=!(db&&activeEvent&&localCredential&&activeStream&&state==='ready'&&$('webcam').readyState>=2);
    $('frames-open').disabled=['countdown','saving'].includes(state);
    $('filters-open').disabled=['countdown','saving'].includes(state);
    $('admin-open').disabled=['countdown','saving'].includes(state);
  }
  function setState(next){state=next;updateCapture();}
  function stopCamera(){if(activeStream){activeStream.getTracks().forEach(t=>t.stop());activeStream=null;}$('webcam').srcObject=null;updateCapture();}
  async function refreshCameras(){
    if(!navigator.mediaDevices?.enumerateDevices)return;
    try{const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput');const sel=$('camera-select');sel.replaceChildren(new Option('Caméra par défaut',''));
      for(const [i,d] of devices.entries())sel.append(new Option(d.label||'Caméra '+(i+1),d.deviceId));if([...sel.options].some(o=>o.value===prefs.cameraId))sel.value=prefs.cameraId;
    }catch{}
  }
  async function initCamera(){
    if(!db){msg('Stockage local indisponible. Rechargez la page.');return;}
    if(!localCredential){openAdmin();amsg('Créez d’abord votre code administrateur avant la première photo.');return;}
    if(!navigator.mediaDevices?.getUserMedia){msg('Caméra indisponible sur ce navigateur.');return;}
    const gen=++cameraGeneration;stopCamera();setState('starting');$('enable-camera').disabled=true;$('camera-message').textContent='Connexion à la caméra…';
    try{
      const video={width:{ideal:1920},height:{ideal:1080}};
      if(prefs.cameraId)video.deviceId={exact:prefs.cameraId};
      let stream;try{stream=await navigator.mediaDevices.getUserMedia({video,audio:false});}catch(e){if(!prefs.cameraId||!['OverconstrainedError','NotFoundError'].includes(e.name))throw e;stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1920},height:{ideal:1080}},audio:false});}
      if(gen!==cameraGeneration){stream.getTracks().forEach(t=>t.stop());return;}
      activeStream=stream;const cam=$('webcam');cam.srcObject=stream;cam.hidden=false;cam.style.transform=prefs.mirror?'scaleX(-1)':'';await cam.play();
      if(gen!==cameraGeneration)return;
      $('welcome').hidden=true;$('camera-tag').hidden=false;$('frame').hidden=!selectedFrame||eventOptions().mode!==1;
      for(const track of stream.getVideoTracks())track.addEventListener('ended',()=>{if(activeStream!==stream)return;stopCamera();$('camera-tag').hidden=true;$('frame').hidden=true;cam.hidden=true;$('camera-message').textContent='La caméra a été déconnectée. Réactivez-la.';if(state==='saving'||state==='result')return;clearSequence();$('welcome').hidden=false;setState('idle');msg('Caméra déconnectée.');});
      setState('ready');msg('Choisissez votre cadre et prenez la pose.');refreshCameras();
    }catch(e){if(gen!==cameraGeneration)return;stopCamera();$('webcam').hidden=true;$('frame').hidden=true;$('welcome').hidden=false;setState('idle');$('camera-message').textContent=e.name==='NotAllowedError'?'Autorisez la caméra dans votre navigateur, puis réessayez.':'Impossible de démarrer la caméra. Vérifiez qu’elle est branchée.';msg('Caméra non activée.');}
    finally{if(gen===cameraGeneration)$('enable-camera').disabled=false;}
  }
  function resetResult(){
    if(returnTimer)clearInterval(returnTimer);returnTimer=null;
    if(currentPhoto&&!currentPhoto.saved){msg('Enregistrez ou téléchargez cette photo avant de continuer.');return;}
    currentPhoto=null;$('photo-result').hidden=true;$('photo-result').removeAttribute('src');$('result-banner').hidden=true;$('result-actions').hidden=true;$('return-time').textContent='';
    if(activeStream){$('webcam').hidden=false;$('camera-tag').hidden=false;$('frame').hidden=!selectedFrame||eventOptions().mode!==1;setState('ready');msg('Prêt pour une nouvelle photo.');}
    else{$('welcome').hidden=false;setState('idle');}
  }
  function clearSequence(){
    if(captureTimer)clearInterval(captureTimer);captureTimer=null;sequence=null;
    $('countdown').hidden=true;$('capture-progress').hidden=true;$('cancel-sequence').hidden=true;
  }
  function cancelSequence(message='Séance annulée. Aucune photo de cette séance n’a été enregistrée.'){
    clearSequence();setState(activeStream?'ready':'idle');if(!activeStream)$('welcome').hidden=false;msg(message);
  }
  function startCountdown(){
    if(state!=='ready'||$('capture').disabled||!activeStream||document.querySelector('dialog[open]'))return;
    if(selectedFrame&&(!$('frame').complete||!$('frame').naturalWidth)){msg('Le cadre n’est pas encore chargé. Réessayez.');return;}
    sequence={options:eventOptions(),eventId:activeEvent.id,eventName:activeEvent.name,frame:selectedFrame,filter,shots:[]};
    beginShotCountdown();
  }
  function beginShotCountdown(){
    if(!sequence||!activeStream){cancelSequence('Caméra déconnectée. Réactivez-la.');return;}
    setState('countdown');let remaining=prefs.countdown;
    const {shots,options}=sequence;
    $('capture-progress').textContent='Photo '+(shots.length+1)+' sur '+options.mode;
    $('countdown').textContent=String(remaining);$('countdown').hidden=false;
    captureTimer=setInterval(()=>{remaining--;if(remaining>0){$('countdown').textContent=remaining;return;}clearInterval(captureTimer);captureTimer=null;$('countdown').hidden=true;takePhoto().catch(()=>cancelSequence('Impossible de créer la photo. Réessayez.'));},1000);
  }
  function cropFrame(ctx,source,w,h,x=0,y=0){
    const vw=source.videoWidth||source.width,vh=source.videoHeight||source.height;
    if(!vw||!vh)throw Error('Caméra pas prête');
    const ratio=w/h,sr=vw/vh;let sx=0,sy=0,sw=vw,sh=vh;
    if(sr>ratio){sw=vh*ratio;sx=(vw-sw)/2;}else{sh=vw/ratio;sy=(vh-sh)/2;}
    ctx.drawImage(source,sx,sy,sw,sh,x,y,w,h);
  }
  function snapshot(mode,key){
    const shot=document.createElement('canvas');shot.width=mode===1?1600:960;shot.height=shot.width*9/16;
    const ctx=shot.getContext('2d',{alpha:false});ctx.filter=FILTERS[key].css;cropFrame(ctx,$('webcam'),shot.width,shot.height);return shot;
  }
  function dateLabel(date){
    if(!date)return '';
    const d=new Date(date+'T12:00:00');return isNaN(d.getTime())?'':d.toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
  }
  function fitText(c,text,maxWidth,size){
    while(size>14){c.font='bold '+size+'px system-ui, sans-serif';if(c.measureText(text).width<=maxWidth)break;size--;}
    return size;
  }
  function centeredBrand(c,x,y,w,h,session,logo){
    c.fillStyle='#141018';c.fillRect(x,y,w,h);c.textAlign='center';c.textBaseline='middle';
    const title=session.options.caption||session.eventName||'DJ ICE';
    if(logo){const scale=Math.min(w*.62/logo.naturalWidth,h*.31/logo.naturalHeight);const lw=logo.naturalWidth*scale,lh=logo.naturalHeight*scale;c.drawImage(logo,x+(w-lw)/2,y+h*.14,lw,lh);}
    const ty=y+h*(logo ? .60 : .42);
    c.fillStyle='#fff4e6';fitText(c,title,w*.86,Math.round(h*.13));c.fillText(title,x+w/2,ty,w*.86);
    c.fillStyle='#e7ba84';c.font=Math.round(h*.077)+'px system-ui, sans-serif';c.fillText(dateLabel(session.options.date)||'DJ ICE',x+w/2,ty+h*.16,w*.86);
  }
  function photoBrand(c,w,h,options,logo){
    if(!options.caption&&!options.date&&!logo)return;
    const scale=w/1600,band=Math.round(110*scale),pad=Math.round(22*scale),date=dateLabel(options.date);
    const y=h-band-pad;let logoW=0;
    c.fillStyle='rgba(15,10,20,.84)';c.fillRect(pad,y,w-2*pad,band);
    if(logo){const k=Math.min(w*.18/logo.naturalWidth,(band-2*pad)/logo.naturalHeight);logoW=logo.naturalWidth*k;c.drawImage(logo,pad*2,y+(band-logo.naturalHeight*k)/2,logoW,logo.naturalHeight*k);}
    const left=logo?logoW+pad*3:pad*2,right=w-pad*2;
    c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff4e6';
    if(options.caption){fitText(c,options.caption,right-left,Math.round(43*scale));c.fillText(options.caption,(left+right)/2,y+band*(date ? .35 : .5),right-left);}
    if(date){c.font=Math.round(29*scale)+'px system-ui, sans-serif';c.fillStyle='#f0c992';c.fillText(date,(left+right)/2,y+band*(options.caption ? .73 : .5),right-left);}
  }
  async function composePhoto(session){
    const canvas=$('canvas'),f=$('frame');let logo=null;
    if(session.options.logo){logo=new Image();logo.src=session.options.logo;await logo.decode();}
    for(const w of [1600,1280,960]){
      const h=Math.round(w*9/16);canvas.width=w;canvas.height=h;const c=canvas.getContext('2d',{alpha:false});
      if(session.options.mode===1)cropFrame(c,session.shots[0],w,h);
      else{
        const gap=Math.round(w*.009),tw=(w-3*gap)/2,th=(h-3*gap)/2;
        c.fillStyle='#141018';c.fillRect(0,0,w,h);
        session.shots.forEach((shot,i)=>cropFrame(c,shot,tw,th,gap+(i%2)*(tw+gap),gap+Math.floor(i/2)*(th+gap)));
        if(session.options.mode===3)centeredBrand(c,2*gap+tw,2*gap+th,tw,th,session,logo);
      }
      if(session.frame){if(!f.complete||!f.naturalWidth)throw Error('Cadre non chargé');c.drawImage(f,0,0,w,h);}
      if(session.options.mode!==3)photoBrand(c,w,h,session.options,logo);
      for(const q of [.90,.82,.72,.60]){const data=canvas.toDataURL('image/jpeg',q);if(data.length<=MAX_JPEG)return data;}
    }
    throw Error('Image trop volumineuse');
  }
  async function savePhoto(){
    if(!currentPhoto)return false;
    const record={...currentPhoto};delete record.saved;
    try{await put('photos',record);currentPhoto.saved=true;await readLocal();$('save-message').textContent='Photo enregistrée sur la borne.';$('save-retry').hidden=true;$('emergency-download').hidden=true;
      if(cloudSession)syncPending();return true;
    }catch(e){$('save-message').textContent=safeError(e);$('save-retry').hidden=false;$('emergency-download').hidden=false;msg('Photo non enregistrée : réessayez ou téléchargez-la.');return false;}
  }
  function startReturnTimer(){
    if(returnTimer)clearInterval(returnTimer);
    let secs=prefs.preview;$('return-time').textContent='Retour automatique dans '+secs+' s';
    returnTimer=setInterval(()=>{secs--;$('return-time').textContent='Retour automatique dans '+secs+' s';if(secs<=0)resetResult();},1000);
  }
  async function takePhoto(){
    if(state!=='countdown'||!activeStream||!sequence){cancelSequence('Caméra indisponible. Réactivez-la.');return;}
    const session=sequence;setState('saving');
    session.shots.push(snapshot(session.options.mode,session.filter));
    if(prefs.flash&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const f=$('flash');f.classList.remove('pop');void f.offsetWidth;f.classList.add('pop');}
    if(session.shots.length<session.options.mode){msg('Photo '+session.shots.length+' prise. Préparez-vous pour la suivante !');beginShotCountdown();return;}
    let image;
    try{image=await composePhoto(session);}catch(e){cancelSequence(e.message==='Cadre non chargé'?'Le cadre n’est pas encore chargé. Réessayez.':'Impossible de créer l’image. Vérifiez la caméra, le logo ou le cadre.');return;}
    clearSequence();
    currentPhoto={id:uuid(),eventId:session.eventId,eventName:session.eventName,image,timestamp:Date.now(),frameUsed:session.frame?.name||'aucun',filter:session.filter,synced:false,saved:false};
    $('result-title').textContent=session.options.mode===1?'Super photo !':'Votre montage est prêt !';
    $('photo-result').src=image;$('photo-result').hidden=false;$('webcam').hidden=true;$('frame').hidden=true;$('camera-tag').hidden=true;$('result-banner').hidden=false;$('result-actions').hidden=false;$('save-message').textContent='Enregistrement…';$('retake').disabled=true;
    const saved=await savePhoto();setState('result');$('retake').disabled=!saved;if(saved)startReturnTimer();
  }
  function downloadFile(data,name){const a=document.createElement('a');a.href=data;a.download=name;document.body.append(a);a.click();a.remove();}
  function printPhoto(p){
    ensureAdmin();if(!isImage(p.image))return;
    const img=$('print-photo');img.src=p.image;$('print-area').hidden=false;
    const run=()=>{if(!isAdmin()){$('print-area').hidden=true;img.removeAttribute('src');return;}window.print();};
    if(img.complete&&img.naturalWidth)run();else img.onload=run;
  }
  window.addEventListener('afterprint',()=>{$('print-area').hidden=true;$('print-photo').removeAttribute('src');});
  // ZIP stored method: JPEG is already compressed; no external dependency needed offline.
  const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
  function binary(n){const a=new Uint8Array(n),v=new DataView(a.buffer);return {a,u16:(o,x)=>v.setUint16(o,x,true),u32:(o,x)=>v.setUint32(o,x,true)};}
  function zipFiles(list){
    const parts=[],central=[];let offset=0,centralSize=0;
    for(const p of list){if(!isImage(p.image))continue;const name=new TextEncoder().encode('djice_'+p.timestamp+'_'+p.id.slice(0,12)+'.jpg');const data=Uint8Array.from(atob(p.image.split(',')[1]),c=>c.charCodeAt(0)),crc=crc32(data);
      const l=binary(30);l.u32(0,0x04034b50);l.u16(4,20);l.u16(6,0x800);l.u16(12,33);l.u32(14,crc);l.u32(18,data.length);l.u32(22,data.length);l.u16(26,name.length);
      const c=binary(46);c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(14,33);c.u32(16,crc);c.u32(20,data.length);c.u32(24,data.length);c.u16(28,name.length);c.u32(42,offset);
      parts.push(l.a,name,data);central.push(c.a,name);offset+=l.a.length+name.length+data.length;centralSize+=c.a.length+name.length;
      if(offset>0x7fffffff||central.length/2>=65535)throw Error('Archive volumineuse');
    }
    const e=binary(22),count=central.length/2;e.u32(0,0x06054b50);e.u16(8,count);e.u16(10,count);e.u32(12,centralSize);e.u32(16,offset);
    return new Blob([...parts,...central,e.a],{type:'application/zip'});
  }
  function mergedPhotos(){
    const map=new Map();for(const p of cloudPhotos)map.set(p.id,{...p,remote:true});for(const p of localPhotos){const r=map.get(p.id);map.set(p.id,{...p,remote:!!r||!!p.synced,local:true});}return [...map.values()].sort((a,b)=>b.timestamp-a.timestamp);
  }
  function allEvents(){
    const map=new Map(events.map(e=>[e.id,e]));
    for(const p of cloudPhotos){const id=p.eventId||LEGACY;if(!map.has(id))map.set(id,{id,name:p.eventName||'Anciennes photos',remote:true});}
    return [...map.values()].sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  }
  function photosFor(id){return mergedPhotos().filter(p=>(p.eventId||LEGACY)===id);}
  function renderGallery(){
    if(!isAdmin())return;
    const selector=$('gallery-event'),old=selector.value,items=allEvents();
    selector.replaceChildren();for(const e of items)selector.append(new Option(e.name,e.id));
    selector.value=items.some(e=>e.id===old)?old:activeEvent?.id||items[0]?.id||'';
    const list=photosFor(selector.value);$('gallery-summary').textContent=list.length+' photo(s) · '+list.filter(p=>p.local&&!p.synced).length+' en local non synchronisée(s).';
    const grid=$('gallery-grid');grid.replaceChildren();
    for(const p of list.slice(0,galleryShown)){
      const card=document.createElement('article');card.className='gallery-item';
      const image=document.createElement('img');image.src=p.image;image.alt='Photo de l’événement';image.loading='lazy';const copy=document.createElement('div');copy.className='gallery-item-info';
      const date=document.createElement('small');date.textContent=new Date(p.timestamp).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})+' · '+(p.remote?'En ligne':'Local');
      const actions=document.createElement('div');actions.className='gallery-actions';
      const btn=(name,fn,cls='')=>{const b=document.createElement('button');b.type='button';b.textContent=name;b.className=cls;b.onclick=fn;return b;};
      actions.append(btn('Télécharger',()=>{ensureAdmin();downloadFile(p.image,'djice_'+p.timestamp+'.jpg');}),btn('Imprimer',()=>printPhoto(p)),btn('Supprimer',()=>deleteImage(p),'danger'));
      copy.append(date,actions);card.append(image,copy);grid.append(card);
    }
    if(!list.length){const p=document.createElement('p');p.className='muted';p.textContent='Aucune photo pour cet événement.';grid.append(p);}
    $('gallery-more').hidden=list.length<=galleryShown;
  }
  async function deleteImage(p){
    ensureAdmin();if(syncBusy){amsg('Attendez la fin de la synchronisation avant de supprimer une photo.');return;}
    if((p.remote||p.synced)&&(!cloudSession||!online())){amsg('Connectez la sauvegarde en ligne avant de supprimer une photo synchronisée.');return;}
    if(!confirm('Supprimer définitivement cette photo'+(p.remote?' localement et en ligne':' de cet appareil')+' ?'))return;
    try{if(p.remote||p.synced)await cloud.erase(p.id);if(p.local)await remove('photos',p.id);cloudPhotos=cloudPhotos.filter(x=>x.id!==p.id);await readLocal();renderGallery();amsg('Photo supprimée.');}catch(e){amsg('Suppression non confirmée. Aucune autre photo n’a été modifiée.');}
  }
  function makeListRow(title,detail,buttons,image){
    const row=document.createElement('div');row.className='list-row';
    if(image){const pic=document.createElement('img');pic.alt='';pic.src=image;row.append(pic);}
    const copy=document.createElement('div');copy.className='copy';const h=document.createElement('strong');h.textContent=title;const sub=document.createElement('small');sub.textContent=detail;copy.append(h,sub);row.append(copy);
    for(const [text,fn,cls] of buttons){const b=document.createElement('button');b.type='button';b.className=cls||'small-btn';b.textContent=text;b.onclick=fn;row.append(b);}return row;
  }
  function renderEventList(){
    const list=$('event-list');list.replaceChildren();for(const e of events){const active=e.id===activeEvent?.id;
      list.append(makeListRow(e.name,active?'Événement actif':photosFor(e.id).length+' photo(s)',active?[]:[['Activer',async()=>{try{ensureAdmin();if(state==='result'){resetResult();if(currentPhoto&&!currentPhoto.saved){amsg('Enregistrez d’abord la photo en cours.');return;}}await config('activeEvent',e.id);activeEvent=e;updateHeader();eventAppearance();renderEventList();hydrateEventOptions();renderFrameVisibility();renderGallery();amsg('Événement actif : '+e.name);}catch(x){amsg(safeError(x));}}]]));}
  }
  function hydrateEventOptions(){
    const options=eventOptions();$('event-settings-name').textContent=activeEvent?.name||'';
    $('event-mode').value=String(options.mode);$('event-caption').value=options.caption;$('event-date').value=options.date;
    $('event-logo').value='';$('event-logo-remove').checked=false;
    const preview=$('event-logo-preview');preview.hidden=!options.logo;if(options.logo)preview.src=options.logo;else preview.removeAttribute('src');
    $('event-logo-remove-label').hidden=!options.logo;
  }
  function renderFrameVisibility(){
    $('frame-event-name').textContent=activeEvent?.name||'';
    const hidden=new Set(eventOptions().hiddenFrames),grid=$('frame-visibility-grid');grid.replaceChildren();
    for(const item of [...BUILTIN,...customFrames]){
      const label=document.createElement('label');label.className='frame-toggle';
      const img=document.createElement('img');img.alt='';img.src=item.src;img.loading='lazy';
      const check=document.createElement('input');check.type='checkbox';check.value=item.id;check.checked=!hidden.has(item.id);
      const name=document.createElement('span');name.textContent=item.name;
      label.append(img,check,name);grid.append(label);
    }
    updateVisibleCount();
  }
  function updateVisibleCount(){
    const checks=[...$('frame-visibility-grid').querySelectorAll('input[type=checkbox]')];
    $('frame-visible-count').textContent=checks.filter(c=>c.checked).length+' cadre(s) proposé(s) sur '+checks.length+' · Sans cadre reste disponible.';
  }
  async function logoFromFile(file){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024)throw Error('Logo PNG, JPEG ou WebP de moins de 8 Mo requis.');
    const u=URL.createObjectURL(file);
    try{const img=new Image();img.src=u;await img.decode();const size=Math.min(1,420/img.naturalWidth,160/img.naturalHeight);
      const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*size));c.height=Math.max(1,Math.round(img.naturalHeight*size));
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);const data=c.toDataURL('image/png');if(data.length>500000)throw Error('Logo trop volumineux.');return data;
    }finally{URL.revokeObjectURL(u);}
  }
  function renderCustomFrames(){
    const list=$('custom-frame-list');list.replaceChildren();for(const f of customFrames)list.append(makeListRow(f.name,'Cadre personnalisé',[['Retirer',async()=>{ensureAdmin();if(!confirm('Retirer ce cadre personnalisé ? Les photos déjà prises restent intactes.'))return;try{await remove('frames',f.id);if(selectedFrame?.id===f.id)setFrame(null);await readLocal();renderCustomFrames();renderFrameVisibility();renderFrames();amsg('Cadre retiré.');}catch(e){amsg(safeError(e));}},'danger']],f.src));
    if(!customFrames.length){const p=document.createElement('p');p.className='muted';p.textContent='Aucun cadre personnalisé ajouté.';list.append(p);}
  }
  function hydratePrefs(){$('setting-countdown').value=prefs.countdown;$('setting-preview').value=prefs.preview;$('setting-mirror').value=String(prefs.mirror);$('setting-flash').checked=prefs.flash;$('camera-select').value=prefs.cameraId;refreshCameras();}
  function refreshAdmin(){if(!isAdmin())return;renderGallery();renderEventList();hydrateEventOptions();renderCustomFrames();renderFrameVisibility();hydratePrefs();updateCloudUI();}
  function showTab(name){if(!isAdmin())return;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===name)));document.querySelectorAll('.tab-panel').forEach(p=>p.hidden=p.id!=='tab-'+name);if(name==='gallery')renderGallery();if(name==='sync'&&!cloudSession&&online())prepareCloud();}
  function openAdmin(){
    if(['countdown','saving'].includes(state))return;
    if(state==='result'&&currentPhoto?.saved)resetResult();
    adminOpen=true;unlocked=false;adminEpoch++;$('admin-content').hidden=true;$('lock-panel').hidden=false;$('lock-form').reset();
    $('lock-title').textContent=localCredential?'Code administrateur de cette borne':'Première configuration de la borne';
    $('lock-description').textContent=localCredential?'Saisissez votre code pour accéder aux photos et aux réglages.':'Choisissez un code d’au moins 6 caractères. Ce code protège l’interface de cet appareil et doit être conservé.';
    $('code-confirm-label').hidden=!!localCredential;$('local-code-confirm').required=!localCredential;$('lock-submit').textContent=localCredential?'Déverrouiller':'Créer le code et ouvrir';
    amsg('');showDialog('admin-dialog');$('local-code').focus();
  }
  function lockAdmin(){
    adminOpen=false;unlocked=false;adminEpoch++; $('admin-content').hidden=true;$('lock-panel').hidden=false;$('lock-form').reset();$('change-code-form').reset();$('email-login').reset();$('gallery-grid').replaceChildren();$('custom-frame-list').replaceChildren();$('event-list').replaceChildren();$('frame-visibility-grid').replaceChildren();$('event-settings-form').reset();$('event-logo-preview').removeAttribute('src');$('event-logo-preview').hidden=true;$('print-photo').removeAttribute('src');$('print-area').hidden=true;amsg('');stopCloudWatch();closeDialog('admin-dialog');updateCapture();
  }
  function revealAdmin(){
    unlocked=true;$('lock-panel').hidden=true;$('admin-content').hidden=false;$('lock-form').reset();amsg('Administration déverrouillée.');galleryShown=48;refreshAdmin();showTab('gallery');if(cloudSession)startCloudWatch();else if(online())prepareCloud();updateCapture();
  }
  function cloudError(e,stage='connexion'){
    const code=typeof e?.code==='string'&&/^[a-z0-9_/.\-]{1,100}$/i.test(e.code)?e.code:(stage==='module'?'chargement-module':(typeof e?.name==='string'&&/^[A-Za-z]+Error$/.test(e.name)?e.name:'erreur-connexion'));
    const messages={
      'auth/popup-blocked':'Le navigateur a bloqué la fenêtre Google. Autorisez les fenêtres pop-up pour ce site, puis réessayez.',
      'auth/popup-closed-by-user':'La fenêtre Google a été fermée. Réessayez en laissant la fenêtre ouverte.',
      'auth/cancelled-popup-request':'Une autre fenêtre Google est déjà ouverte. Fermez-la puis réessayez.',
      'auth/unauthorized-domain':'Le domaine du site n’est pas encore autorisé par Firebase. Rechargez la page et réessayez.',
      'auth/operation-not-allowed':'La connexion Google n’est pas activée côté Firebase.',
      'auth/network-request-failed':'Firebase est inaccessible. Vérifiez Internet, les bloqueurs de contenu et réessayez.',
      'auth/web-storage-unsupported':'Le navigateur bloque le stockage nécessaire à Google. Ouvrez le site dans Chrome ou Edge, hors navigation privée.',
      'auth/operation-not-supported-in-this-environment':'Ouvrez directement le site dans Chrome ou Edge plutôt que dans une application intégrée.',
      'auth/invalid-api-key':'La configuration Firebase du site doit être vérifiée.',
      'auth/api-key-not-valid.-please-pass-a-valid-api-key.':'La clé Firebase est refusée par Google. Vérifiez la clé et sa configuration dans Google Cloud.',
      'auth/invalid-credential':'Identifiants refusés. Vérifiez le compte utilisé.',
      'auth/user-disabled':'Ce compte est désactivé.',
      'auth/internal-error':'Google n’a pas pu démarrer la connexion. Réessayez dans Chrome ou Edge.',
      'permission-denied':'Ce compte n’a pas accès à la galerie DJ ICE. Sélectionnez votre compte Google administrateur.',
      'unavailable':'La connexion à la galerie est momentanément indisponible.',
      'chargement-module':'Impossible de charger le service de connexion Google. Vérifiez Internet ou les bloqueurs de contenu, puis rechargez le site.',
      'SecurityError':'Le navigateur refuse l’ouverture de la connexion Google. Ouvrez le site dans un onglet Chrome ou Edge normal.',
      'TypeError':'Une erreur technique empêche le démarrage de Google.',
      'erreur-connexion':'Une erreur technique empêche la connexion Google.'
    };
    const raw=typeof e?.message==='string'?e.message:typeof e==='string'?e:'';
    const details=raw.replace(/https?:\/\/[^\s]+/g,'[adresse]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[e-mail]').replace(/[A-Za-z0-9_-]{32,}/g,'[identifiant]').replace(/[\r\n]+/g,' ').slice(0,200);
    return (messages[code]||'Connexion impossible. Réessayez avec le compte administrateur dans Chrome ou Edge.')+' (Code : '+code+')'+((code==='TypeError'||code==='SecurityError'||code==='erreur-connexion'||code==='chargement-module')&&details?' — '+details:'');
  }
  async function prepareCloud(){
    if(cloud||cloudSession||!online())return !!cloud;
    if(cloudPreparing)return cloudPreparing;
    cloudLoadFailed=false;
    cloudPreparing=(async()=>{
      try{
        const module=await import('./booth-cloud.js?v=pro4');
        await module.ready();
        cloud=module;
        return true;
      }catch(e){cloudLoadFailed=true;console.warn('DJ ICE: chargement de la connexion',e?.code||e?.name||'inconnu');if(isAdmin()&&!$('tab-sync').hidden)amsg(cloudError(e,'module'));return false;}
      finally{cloudPreparing=null;updateCloudUI();}
    })();
    updateCloudUI();return cloudPreparing;
  }
  async function connectCloud(method,email,password){
    ensureAdmin();if(!online()){amsg('Connexion Internet nécessaire pour ouvrir la sauvegarde en ligne.');return;}
    if(cloudBusy)return;
    if(!cloud){
      const ready=await prepareCloud();
      if(ready&&isAdmin())amsg('Connexion prête : cliquez de nouveau sur le bouton pour ouvrir Google.');
      return;
    }
    const session=adminEpoch;cloudBusy=true;updateCloudUI();amsg('Connexion sécurisée… choisissez votre compte dans la fenêtre Google.');
    try{
      // Do not await any network or SDK setup before opening Google's popup.
      await cloud.connect(method,email,password);
      if(session!==adminEpoch||!isAdmin()){await cloud.disconnect();return;}
      cloudSession=true;cloudWatchError=false;amsg('Sauvegarde en ligne connectée. Les photos locales seront synchronisées.');updateCloudUI();updateHeader();startCloudWatch();syncPending();
    }catch(e){cloudSession=false;if(cloud)await cloud.disconnect().catch(()=>{});if(isAdmin()){console.warn('DJ ICE: connexion',e?.code||e?.name||'inconnu');amsg(cloudError(e));}updateCloudUI();updateHeader();}
    finally{cloudBusy=false;updateCloudUI();$('cloud-password').value='';}
  }
  function stopCloudWatch(){if(cloudUnsub){cloudUnsub();cloudUnsub=null;}cloudPhotos=[];}
  function startCloudWatch(){
    if(!cloudSession||!cloud||!isAdmin())return;
    stopCloudWatch();cloudUnsub=cloud.watch(photos=>{if(!isAdmin())return;cloudPhotos=photos.filter(p=>isImage(p.image)&&typeof p.id==='string'&&Number.isFinite(p.timestamp));cloudWatchError=false;renderGallery();updateCloudUI();},()=>{cloudWatchError=true;updateCloudUI();amsg('Le chargement des photos en ligne a échoué. Les photos locales restent accessibles.');});
  }
  function updateCloudUI(){
    if(!isAdmin())return;
    $('cloud-state').textContent=cloudSession?(cloudWatchError?'Connecté — galerie distante indisponible':online()?'Compte connecté — sauvegarde active':'Compte connecté — attente d’Internet'):(cloudPreparing?'Préparation de la connexion sécurisée…':cloud?'Connexion Google prête. Les photos restent sur cette borne jusqu’à la connexion.':cloudLoadFailed?'Chargement de Firebase impossible : les photos restent sur cette borne.':'Non connecté : les photos restent sur cette borne.');
    const google=$('google-login');google.hidden=cloudSession;google.disabled=cloudBusy||!!cloudPreparing;
    google.textContent=cloudBusy?'Connexion en cours…':cloudPreparing?'Préparation de Google…':cloudLoadFailed?'Réessayer le chargement':'Connexion Google';
    $('email-login-wrap').hidden=cloudSession;$('cloud-logout').hidden=!cloudSession;$('cloud-sync').hidden=!cloudSession;
  }
  async function syncPending(){
    if(!cloudSession||!cloud||!online())return;if(syncBusy){syncAgain=true;return;}syncBusy=true;syncAgain=false;
    try{
      const pending=(await all('photos')).filter(p=>!p.synced&&isImage(p.image));
      let done=0;for(const p of pending){if(!cloudSession||!online())break;try{await cloud.save(p);const current=await get('photos',p.id);if(current)await put('photos',{...current,synced:true});done++;$('sync-progress').textContent=done+' / '+pending.length+' photo(s) synchronisée(s).';}catch(e){$('sync-progress').textContent='Synchronisation interrompue. Les photos restent enregistrées localement.';break;}}
      await readLocal();if(isAdmin())renderGallery();
    }catch(e){$('sync-progress').textContent='Sauvegarde indisponible. Les photos restent locales.';}
    finally{syncBusy=false;if(syncAgain&&cloudSession&&online())syncPending();}
  }
  async function disconnectCloud(){cloudSession=false;stopCloudWatch();if(cloud)await cloud.disconnect().catch(()=>{});updateCloudUI();updateHeader();renderGallery();amsg('Sauvegarde déconnectée. Les photos locales sont conservées.');}
  async function addCustomFrame(file,name){
    if(file.type!=='image/png'||file.size>12*1024*1024)throw Error('PNG de moins de 12 Mo requis.');
    if(customFrames.length>=40)throw Error('Maximum de 40 cadres personnalisés.');
    const u=URL.createObjectURL(file);try{
      const img=new Image();img.src=u;await img.decode();
      if(!img.naturalWidth||!img.naturalHeight)throw Error('Image invalide.');
      const size=Math.min(1,1920/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*size));c.height=Math.max(1,Math.round(img.naturalHeight*size));c.getContext('2d').drawImage(img,0,0,c.width,c.height);
      const src=c.toDataURL('image/png');if(src.length>6500000)throw Error('Cadre trop volumineux. Réduisez la résolution.');ensureAdmin();await put('frames',{id:uuid(),name,src,createdAt:Date.now()});await readLocal();renderCustomFrames();renderFrameVisibility();renderFrames();
    }finally{URL.revokeObjectURL(u);}
  }
  function bindForm(id,fn){$(id).addEventListener('submit',async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button[type=submit]');button.disabled=true;try{await fn();}catch(err){amsg(err?.message&&err.message.length<140?err.message:safeError(err));}finally{button.disabled=false;}});}
  function bind(){
    $('enable-camera').onclick=initCamera;$('capture').onclick=startCountdown;$('cancel-sequence').onclick=()=>{if(state==='countdown')cancelSequence();};$('retake').onclick=resetResult;
    $('save-retry').onclick=async()=>{if(await savePhoto()){$('retake').disabled=false;startReturnTimer();}};
    $('emergency-download').onclick=()=>{if(!currentPhoto)return;downloadFile(currentPhoto.image,'djice_photo_recuperee.jpg');if(confirm('Photo téléchargée. Avez-vous vérifié le fichier avant de revenir à la caméra ?')){currentPhoto.saved=true;resetResult();}};
    $('frames-open').onclick=()=>{renderFrames();showDialog('frames-dialog');};$('filters-open').onclick=()=>{renderFilters();showDialog('filters-dialog');};
    document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>closeDialog(b.dataset.close));
    $('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else msg('Plein écran non pris en charge : utilisez le mode plein écran du navigateur.');}catch{msg('Plein écran indisponible.');}};
    $('admin-open').onclick=openAdmin;$('admin-close').onclick=lockAdmin;$('lock-admin').onclick=lockAdmin;
    $('admin-dialog').addEventListener('cancel',e=>{e.preventDefault();lockAdmin();});
    $('admin-dialog').addEventListener('close',()=>{if(adminOpen)lockAdmin();});
    document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
    $('gallery-event').onchange=()=>{galleryShown=48;renderGallery();};$('gallery-more').onclick=()=>{galleryShown+=48;renderGallery();};
    $('download-zip').onclick=async()=>{try{ensureAdmin();const list=photosFor($('gallery-event').value);if(!list.length){amsg('Aucune photo à télécharger.');return;}const button=$('download-zip');button.disabled=true;amsg('Préparation de l’archive…');await wait(30);try{const blob=zipFiles(list),url=URL.createObjectURL(blob);downloadFile(url,'djice_'+($('gallery-event').value||'photos').slice(0,30)+'.zip');setTimeout(()=>URL.revokeObjectURL(url),60000);amsg('Archive préparée. Vérifiez votre téléchargement.');}finally{button.disabled=false;}}catch(e){amsg('Impossible de créer le ZIP. Téléchargez les photos séparément.');}};
    bindForm('lock-form',async()=>{
      if(Date.now()<nextAttempt){amsg('Trop de tentatives. Patienter quelques secondes.');return;}
      const key=$('local-code').value;const session=adminEpoch;
      if(!localCredential){if(key.length<6||key!==$('local-code-confirm').value){amsg('Les deux codes doivent être identiques (6 caractères minimum).');return;}await setCode(key);}
      else{const hash=await hashCode(key,localCredential.salt);if(hash!==localCredential.hash){failedLogins++;if(failedLogins>=5)nextAttempt=Date.now()+15000;amsg('Code incorrect.');$('local-code').value='';return;}}
      if(adminEpoch!==session||!adminOpen)return;failedLogins=0;nextAttempt=0;revealAdmin();
    });
    bindForm('event-form',async()=>{ensureAdmin();const name=$('new-event-name').value.trim();if(!name)return;if(currentPhoto&&!currentPhoto.saved){amsg('Enregistrez d’abord la photo en cours.');return;}await createEvent(name);$('event-form').reset();eventAppearance();renderEventList();hydrateEventOptions();renderFrameVisibility();renderGallery();$('gallery-event').value=activeEvent.id;renderGallery();amsg('Nouvel événement créé et actif.');});
    bindForm('event-settings-form',async()=>{
      ensureAdmin();const id=activeEvent.id,epoch=adminEpoch,old=eventOptions();
      const mode=Number($('event-mode').value),caption=$('event-caption').value.trim().slice(0,60),date=$('event-date').value;
      const file=$('event-logo').files[0],drop=$('event-logo-remove').checked;
      const logo=file?await logoFromFile(file):drop?'':old.logo;
      await saveEventOptions({mode,caption,date,logo},id,epoch);if(isAdmin()&&adminEpoch===epoch){hydrateEventOptions();amsg('Personnalisation enregistrée pour cet événement.');}
    });
    $('frame-visibility-grid').onchange=updateVisibleCount;
    for(const [id,checked] of [['frames-show-all',true],['frames-hide-all',false]])$(id).onclick=()=>{ensureAdmin();$('frame-visibility-grid').querySelectorAll('input[type=checkbox]').forEach(c=>c.checked=checked);updateVisibleCount();};
    bindForm('frame-visibility-form',async()=>{
      ensureAdmin();const epoch=adminEpoch,id=activeEvent.id;
      const hiddenFrames=[...$('frame-visibility-grid').querySelectorAll('input[type=checkbox]')].filter(c=>!c.checked).map(c=>c.value);
      await saveEventOptions({hiddenFrames},id,epoch);if(isAdmin()&&adminEpoch===epoch){renderFrameVisibility();amsg('Cadres disponibles enregistrés pour cet événement.');}
    });
    bindForm('frame-form',async()=>{ensureAdmin();const file=$('new-frame-file').files[0],name=$('new-frame-name').value.trim();if(!file||!name)return;await addCustomFrame(file,name);$('frame-form').reset();amsg('Cadre ajouté sur cette borne.');});
    bindForm('settings-form',async()=>{ensureAdmin();const changed=prefs.cameraId!==$('camera-select').value;prefs=safePrefs({countdown:Number($('setting-countdown').value),preview:Number($('setting-preview').value),mirror:$('setting-mirror').value==='true',flash:$('setting-flash').checked,cameraId:$('camera-select').value});await config('prefs',prefs);$('webcam').style.transform=prefs.mirror?'scaleX(-1)':'';if(changed&&activeStream)await initCamera();amsg('Réglages enregistrés.');});
    bindForm('change-code-form',async()=>{ensureAdmin();const v=$('new-code').value;if(v.length<6||v!==$('new-code-confirm').value){amsg('Les codes doivent être identiques.');return;}await setCode(v);$('change-code-form').reset();amsg('Code modifié.');});
    $('google-login').onclick=()=>connectCloud('google');bindForm('email-login',()=>connectCloud('email',$('cloud-email').value,$('cloud-password').value));
    $('cloud-logout').onclick=()=>{ensureAdmin();disconnectCloud();};$('cloud-sync').onclick=()=>{ensureAdmin();syncPending();startCloudWatch();};
    window.addEventListener('online',()=>{updateHeader();updateCloudUI();if(cloudSession)syncPending();else if(isAdmin())prepareCloud();});
    window.addEventListener('offline',()=>{updateHeader();updateCloudUI();});
    document.addEventListener('keydown',e=>{if(e.code==='Space'&&!document.querySelector('dialog[open]')&&!['INPUT','SELECT','TEXTAREA','BUTTON'].includes(document.activeElement?.tagName)&&state==='ready'){e.preventDefault();startCountdown();}});
    $('webcam').addEventListener('loadeddata',updateCapture);
    window.addEventListener('pagehide',()=>{cameraGeneration++;clearSequence();stopCamera();stopCloudWatch();});
  }
  async function start(){
    bind();renderFrames();renderFilters();
    try{
      db=await openDB();prefs=safePrefs((await get('config','prefs'))?.value);localCredential=(await get('config','credential'))?.value||null;
      const activeId=(await get('config','activeEvent'))?.value;activeEvent=activeId?{id:activeId}:null;await readLocal();
      if(!activeEvent)await createEvent('Soirée DJ ICE');
      updateHeader();eventAppearance();updateCapture();
      if(!localCredential)msg('Première utilisation : créez votre code administrateur dans Administration.');
      else msg('Touchez « Activer la caméra » pour commencer.');
    }catch(e){$('enable-camera').disabled=true;$('admin-open').disabled=true;msg('Stockage local indisponible. Utilisez un navigateur normal et vérifiez l’espace disponible.');}
    if('serviceWorker' in navigator){navigator.serviceWorker.register('./sw.js?v=pro7').catch(()=>{/* Le stockage des photos reste local même sans le cache de l’application. */});}
  }
  start().catch(()=>msg('Le Photobooth n’a pas pu démarrer.'));
})();
