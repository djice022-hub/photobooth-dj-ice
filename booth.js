'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const mode=window.DJICE_BOOTH_MODE;
  if(mode!=='admin'&&mode!=='public')return;
  const guest=mode==='public';
  const publicToken=guest?new URLSearchParams(location.search).get('public'):'';
  let publicWin=null,publicKey='',publicTimer=null,publicPaired=false,remoteCloud=false,publicLastPhoto='',publicSettingsPending=false,publicSettingsTimer=null,publicRefreshing=false;
  let publicSharePending=null;
  let paperStock=null,backupHandle=null,backupQueue=Promise.resolve(),backupGeneration=0,cameraRetryTimer=null,cameraRetryCount=0,cameraWanted=false,closing=false,guestPrintCount=0;
  const protocol='DJICE_BOOTH_SCREEN_V1';
  const send=(win,key,type,extra={})=>{try{win?.postMessage({protocol,key,type,...extra},location.origin);}catch{}};
  const toAdmin=(type,extra)=>send(window.opener,publicToken,type,extra);
  const toGuest=(type,extra)=>send(publicWin,publicKey,type,extra);
  const validPublic=()=>!!publicWin&&!publicWin.closed;
  const canShare=()=>guest?remoteCloud:cloudSession;
  function publicState(){if(validPublic())toGuest('status',{share:!!(cloudSession&&isAdmin()&&prefs.share&&online())});}
  function updatePublicUI(message){
    if(guest)return;
    const active=validPublic();
    $('public-open-label').textContent=active?'Afficher l’écran public':'Écran public';
    $('public-close').hidden=!active;
    $('public-status').dataset.state=message?'notice':active?(publicPaired?'open':'opening'):'closed';
    $('public-status').textContent=message||(active?publicPaired?'Écran public ouvert':'Ouverture de l’écran…':'Écran public fermé');
  }
  function notifySettings(){if(!guest&&validPublic())toGuest('settings');}
  function openPublic(){
    ensureAdmin();
    if(validPublic()){publicWin.focus();updatePublicUI();return;}
    publicKey=uuid()+uuid();publicPaired=false;publicLastPhoto='';
    const url=new URL('index.html',location.href);url.searchParams.set('public',publicKey);url.searchParams.set('v','pro26');
    publicWin=window.open(url.href,'DJICE-photobooth-public','popup,width=1200,height=800');
    if(!publicWin){publicKey='';updatePublicUI('Autorisez les fenêtres pop-up pour ouvrir l’écran public.');return;}
    clearInterval(publicTimer);publicTimer=setInterval(()=>{
      if(!validPublic()){clearInterval(publicTimer);publicTimer=null;publicWin=null;publicKey='';publicPaired=false;updatePublicUI();return;}
      publicState();
    },2000);
    updatePublicUI();
  }
  function closePublic(){
    ensureAdmin();
    if(validPublic())toGuest('close');
    else updatePublicUI();
  }
  function schedulePublicSettings(){
    if(!guest||!publicPaired)return;
    publicSettingsPending=true;clearTimeout(publicSettingsTimer);publicSettingsTimer=setTimeout(refreshPublicSettings,180);
  }
  async function refreshPublicSettings(){
    if(!guest||!publicSettingsPending||!db||publicRefreshing||!['idle','ready'].includes(state)||document.querySelector('dialog[open]'))return;
    publicRefreshing=true;publicSettingsPending=false;
    try{
      const previous=prefs.cameraId;
      prefs=safePrefs((await get('config','prefs'))?.value);
      const id=(await get('config','activeEvent'))?.value;activeEvent=id?{id}:null;
      await readLocal();await refreshPaper();
      if(selectedFrame)selectedFrame=frameById(selectedFrame.id);
      eventAppearance();$('webcam').style.transform=prefs.mirror?'scaleX(-1)':'';
      if(activeStream&&previous!==prefs.cameraId)await initCamera();
    }catch{msg('Impossible d’actualiser les réglages. Réessayez depuis la régie.');}
    finally{publicRefreshing=false;if(publicSettingsPending)schedulePublicSettings();}
  }
  function waitForAdmin(){
    return new Promise((resolve,reject)=>{
      let timer=null,timeout=null;
      const finish=(ok)=>{clearInterval(timer);clearTimeout(timeout);window.removeEventListener('message',onStatus);ok?resolve():reject(Error('Écran non autorisé'));};
      const onStatus=e=>{
        if(e.origin!==location.origin||e.source!==window.opener||e.data?.protocol!==protocol||e.data.key!==publicToken||e.data.type!=='status')return;
        publicPaired=true;remoteCloud=e.data.share===true;finish(true);
      };
      window.addEventListener('message',onStatus);toAdmin('ready');
      timer=setInterval(()=>toAdmin('ready'),500);timeout=setTimeout(()=>finish(false),12000);
    });
  }
  function bindPublicBridge(){
    window.addEventListener('message',async e=>{
      const d=e.data;
      if(e.origin!==location.origin||d?.protocol!==protocol)return;
      if(guest){
        if(e.source!==window.opener||d.key!==publicToken||!publicPaired)return;
        if(d.type==='status'){remoteCloud=d.share===true;updateShareButton();}
        else if(d.type==='settings'){schedulePublicSettings();if(db)refreshPaper().catch(()=>{});}
        else if(d.type==='close'){
          if(printing||['countdown','saving'].includes(state)||currentPhoto&&!currentPhoto.saved){toAdmin('busy');return;}
          closing=true;cameraWanted=false;clearTimeout(cameraRetryTimer);stopCamera();window.close();document.documentElement.classList.remove('booth-ready');$('booth-start-status').textContent='Écran fermé par DJ ICE.';
        }else if(d.type==='share-result'&&publicSharePending?.id===d.request){
          const pending=publicSharePending;publicSharePending=null;clearTimeout(pending.timer);
          d.url?pending.resolve(d.url):pending.reject(Error('Partage indisponible'));
        }
        return;
      }
      if(!validPublic()||e.source!==publicWin||d.key!==publicKey)return;
      if(d.type==='ready'){publicPaired=true;publicState();updatePublicUI();return;}
      if(d.type==='busy'){updatePublicUI('Une séance est en cours. Fermez l’écran après l’enregistrement de la photo.');return;}
      if(d.type==='saved'&&typeof d.id==='string'&&d.id.length<=80){
        try{
          publicLastPhoto=d.id;
          const photo=await get('photos',d.id);
          if(!photo||!isImage(photo.image))return;
          await readLocal();if(isAdmin())renderGallery();
          queueBackup([photo]);if(cloudSession)syncPending();
        }catch{}
      }else if(d.type==='print-update'){refreshPaper().catch(()=>{});
      }else if(d.type==='share'&&typeof d.request==='string'&&d.request.length<=80){
        let url='';
        try{
          if(!isAdmin()||!cloudSession||!cloud||!online()||!prefs.share||d.id!==publicLastPhoto)throw Error('Partage indisponible');
          const photo=await get('photos',d.id);
          if(!photo||!isImage(photo.image))throw Error('Photo indisponible');
          const payload=await tools.encryptPhoto(photo.image);await cloud.publishShare(payload.id,payload);
          const target=new URL('photo.html',location.href);target.search='';target.hash=payload.id+'.'+payload.secret;url=target.href;
        }catch{}
        if(validPublic()&&e.source===publicWin&&d.key===publicKey)toGuest('share-result',{request:d.request,url});
      }
    });
  }
  function requestGuestShare(id){
    return new Promise((resolve,reject)=>{
      const request=uuid(),timer=setTimeout(()=>{if(publicSharePending?.id===request)publicSharePending=null;reject(Error('Régie indisponible'));},12000);
      publicSharePending={id:request,resolve,reject,timer};toAdmin('share',{id,request});
    });
  }
  const DB_NAME='djice-photobooth-pro',DB_VERSION=1, LEGACY='legacy', MAX_JPEG=650000;
  const BUILT_IN_NAMES=['Art déco or et bleu','Soirée tropicale','Fête multicolore','Bonne retraite','Anniversaire néon','Départ en retraite','Mariage végétal','Noël argenté','Noël traditionnel','Anniversaire ballons','Anniversaire festif','Mariage floral','Anniversaire or','Anniversaire tropical','Anniversaire violet'];
  const BUILTIN=BUILT_IN_NAMES.map((name,i)=>({id:'cadre'+(i+1),name,src:'frames/cadre'+(i+1)+'.png',builtin:true}));
  const FILTERS={color:{label:'Couleur',css:'none'},mono:{label:'Noir et blanc',css:'grayscale(1)'},sepia:{label:'Sépia',css:'sepia(.9)'}};
  const DEFAULTS={countdown:3,preview:15,mirror:true,flash:true,cameraId:'',animations:true,sound:false,volume:55,autoPrint:true,guestPrint:true,printLimit:1,printQuality:'high',reconnect:true,kiosk:false,share:false,printFormat:'standard'};
  let db, prefs={...DEFAULTS}, events=[], activeEvent=null, customFrames=[], localPhotos=[], cloudPhotos=[], selectedFrame=null, filter='color', activeStream=null, cameraGeneration=0;
  let state='idle',captureTimer=null,returnTimer=null,currentPhoto=null,unlocked=false,cloud=null,cloudPreparing=null,cloudBusy=false,cloudLoadFailed=false,cloudSession=false,cloudUnsub=null,syncBusy=false,syncAgain=false,cloudWatchError=false,adminEpoch=0, galleryShown=48;
  let sequence=null,slide=null,shareLink='',shareRequest=0,shareTimeout=null,printing=null;
  const isGIF=s=>typeof s==='string'&&s.length<=1500000&&/^data:image\/gif;base64,[A-Za-z0-9+/=]+$/.test(s);
  const tools=window.BoothTools,studio=window.BoothStudio;
  const isStrip=s=>typeof s==='string'&&s.length<=650000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);
  let makerRevision=0,diagnosticRevision=0;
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
  const get=(s,id)=>tx(s,'readonly',x=>x.get(id)),all=s=>tx(s,'readonly',x=>x.getAll());
  const put=async(s,v)=>{const result=await tx(s,'readwrite',x=>x.put(v));if(['events','frames','config'].includes(s))notifySettings();return result;};
  const remove=async(s,id)=>{const result=await tx(s,'readwrite',x=>x.delete(id));if(['events','frames','config'].includes(s))notifySettings();return result;};
  async function config(id,value){await put('config',{id,value});}
  function safePrefs(v){return {countdown:[3,5,10].includes(v?.countdown)?v.countdown:3,preview:[10,15,30].includes(v?.preview)?v.preview:15,mirror:typeof v?.mirror==='boolean'?v.mirror:true,flash:typeof v?.flash==='boolean'?v.flash:true,cameraId:typeof v?.cameraId==='string'?v.cameraId:'',animations:v?.animations!==false,sound:v?.sound===true,volume:Number.isFinite(v?.volume)?Math.max(0,Math.min(100,v.volume)):55,autoPrint:v?.guestPrint!==false,guestPrint:v?.guestPrint!==false,printLimit:[1,2,3].includes(v?.printLimit)?v.printLimit:1,printQuality:v?.printQuality==='standard'?'standard':'high',reconnect:v?.reconnect!==false,kiosk:v?.kiosk===true,share:v?.share===true,printFormat:['standard','square','strip','strips'].includes(v?.printFormat)?v.printFormat:'standard'};}
  async function readLocal(){
    localPhotos=guest?[]:(await all('photos')).filter(p=>p&&isImage(p.image)&&typeof p.id==='string');
    events=(await all('events')).filter(e=>e&&typeof e.id==='string'&&typeof e.name==='string');
    customFrames=(await all('frames')).filter(f=>f&&typeof f.id==='string'&&typeof f.name==='string'&&typeof f.src==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(f.src));
    activeEvent=events.find(e=>e.id===activeEvent?.id)||events[0]||null;
    updateHeader();if(isAdmin())renderStats();
  }
  async function createEvent(name){
    const item={id:uuid(),name:name.trim(),createdAt:Date.now()};
    await put('events',item);await config('activeEvent',item.id);activeEvent=item;await readLocal();return item;
  }
  function eventOptions(event=activeEvent){
    const v=event?.options||{};
    return {mode:[1,3,4,6].includes(v.mode)?v.mode:1,
      caption:typeof v.caption==='string'?v.caption.trim().slice(0,60):'',
      date:typeof v.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v.date)?v.date:'',
      logo:typeof v.logo==='string'&&v.logo.length<=500000&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v.logo)?v.logo:'',
      hiddenFrames:Array.isArray(v.hiddenFrames)?v.hiddenFrames.filter(x=>typeof x==='string').slice(0,100):[],
      welcomeTitle:typeof v.welcomeTitle==='string'?v.welcomeTitle.trim().slice(0,60):'',
      welcomeMessage:typeof v.welcomeMessage==='string'?v.welcomeMessage.trim().slice(0,160):'',
      welcomeBg:typeof v.welcomeBg==='string'&&/^#[a-f0-9]{6}$/i.test(v.welcomeBg)?v.welcomeBg:'#0b0910',
      welcomeAccent:typeof v.welcomeAccent==='string'&&/^#[a-f0-9]{6}$/i.test(v.welcomeAccent)?v.welcomeAccent:'#f22c80',
      welcomeImage:typeof v.welcomeImage==='string'&&v.welcomeImage.length<=750000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v.welcomeImage)?v.welcomeImage:'',
      welcomeLogo:v.welcomeLogo===true};
  }
  function visibleFrames(){const hidden=new Set(eventOptions().hiddenFrames);return [...BUILTIN,...customFrames].filter(f=>!hidden.has(f.id));}
  function eventAppearance(){
    if(selectedFrame&&!visibleFrames().some(f=>f.id===selectedFrame.id))setFrame(null);else if(selectedFrame)setFrame(selectedFrame);else renderFrames();
    const options=eventOptions(),mode=options.mode;
    $('capture-label').textContent=mode===6?'Créer un GIF':mode===1?'Prendre une photo':'Prendre '+mode+' photos';
    $('capture-mode').textContent=mode===6?'GIF animé · 6 images':mode===1?'Mode classique · 1 photo':'Mode photomaton · '+mode+' prises';
    $('frame-hint').textContent=mode===6?'Le cadre sera ajouté à chaque image du GIF.':mode===1?'Un cadre pour votre souvenir.':'Le cadre sera appliqué au montage final.';
    $('welcome-title').textContent=options.welcomeTitle||'À vous de jouer !';
    $('welcome-message').textContent=options.welcomeMessage||'Choisissez votre cadre, prenez la pose et créez votre souvenir.';
    $('welcome-logo').src=options.welcomeLogo&&options.logo?options.logo:'logo.png';
    $('welcome').style.backgroundColor=options.welcomeBg;
    $('welcome').style.backgroundImage=options.welcomeImage?'linear-gradient(180deg,rgba(0,0,0,.53),rgba(0,0,0,.83)),url("'+options.welcomeImage+'")':options.welcomeBg==='#0b0910'?'':'linear-gradient(180deg,transparent,rgba(0,0,0,.45))';
    document.documentElement.style.setProperty('--event-accent',options.welcomeAccent);
    const rgb=options.welcomeAccent.slice(1).match(/../g).map(x=>parseInt(x,16));const light=(rgb[0]*299+rgb[1]*587+rgb[2]*114)/1000>155;document.documentElement.style.setProperty('--event-text',light?'#100c14':'#ffffff');
    applyPrefs();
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
    if(!guest){$('admin-event-name').textContent=activeEvent?.name||'Aucun événement';$('local-status').textContent=cloudSession?(online()?'Sauvegarde en ligne connectée · photos conservées sur cet appareil.':'Hors connexion : photos enregistrées sur cet appareil.'):'Photos conservées sur cet appareil.';}
    const count=localPhotos.filter(p=>p.eventId===activeEvent?.id).length;
    $('photo-count').textContent=count+' photo'+(count===1?'':'s');
    $('network-status').textContent=cloudSession?(online()?'Sauvegarde en ligne':'Hors connexion — local'):(online()?'Mode local':'Hors connexion');
    $('network-status').classList.toggle('online',cloudSession&&online());
    $('session-hint').textContent=cloudSession?'Enregistrement local + synchronisation':'Les photos sont conservées sur cette borne.';
  }
  function showDialog(id){const d=$(id);if(!d.open)d.showModal();}
  function closeDialog(id){const d=$(id);if(d.open)d.close();}
  function isAdmin(){return !guest&&unlocked&&$('admin-dialog').open;}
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
  function applyPrefs(){
    document.body.classList.toggle('kiosk-mode',guest&&prefs.kiosk);
    document.body.classList.toggle('animations-on',prefs.animations);
    $('fullscreen').hidden=false;
    updateShareButton();
  }
  function updateShareButton(){$('share-current').hidden=!(state==='result'&&currentPhoto?.saved&&prefs.share&&canShare()&&online());updateGuestPrint();}
  function updateCapture(){
    $('cancel-sequence').hidden=state!=='countdown'||!sequence;
    $('capture-progress').hidden=!sequence||sequence.options.mode===1||!['countdown','saving'].includes(state);
    $('capture').disabled=!(guest&&publicPaired&&db&&activeEvent&&activeStream&&state==='ready'&&$('webcam').readyState>=2);
    $('frames-open').disabled=['countdown','saving'].includes(state);
    $('filters-open').disabled=['countdown','saving'].includes(state);
    updateShareButton();
  }
  function setState(next){state=next;updateCapture();if(publicSettingsPending&&['idle','ready'].includes(state))schedulePublicSettings();}
  function stopCamera(){if(activeStream){const old=activeStream;activeStream=null;old.getTracks().forEach(t=>t.stop());}$('webcam').srcObject=null;updateCapture();}
  async function refreshCameras(){
    if(!navigator.mediaDevices?.enumerateDevices)return;
    try{const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput');const sel=$('camera-select');sel.replaceChildren(new Option('Caméra par défaut',''));
      for(const [i,d] of devices.entries())sel.append(new Option(d.label||'Caméra '+(i+1),d.deviceId));if([...sel.options].some(o=>o.value===prefs.cameraId))sel.value=prefs.cameraId;
    }catch{}
  }
  function cameraErrorMessage(error){
    const code=error?.name||'';
    const descriptions={
      NotAllowedError:'Autorisez la caméra dans les paramètres du navigateur (ou de Windows), puis réessayez.',
      PermissionDeniedError:'Autorisez la caméra dans les paramètres du navigateur, puis réessayez.',
      NotFoundError:'Aucune caméra détectée. Branchez votre webcam ou vérifiez qu’elle est activée.',
      DevicesNotFoundError:'Aucune caméra détectée. Vérifiez le branchement de votre webcam.',
      NotReadableError:'La caméra est inaccessible ou déjà utilisée. Fermez les autres applications ou onglets utilisant la caméra, puis réessayez.',
      TrackStartError:'La caméra est inaccessible. Fermez les autres applications qui l’utilisent.',
      OverconstrainedError:'La caméra sélectionnée ne prend pas en charge les réglages demandés. Choisissez « Caméra par défaut » dans Administration > Réglages.',
      AbortError:'Le démarrage de la caméra a été interrompu. Fermez les autres applications utilisant la caméra et réessayez.',
      SecurityError:'Le navigateur bloque la caméra. Vérifiez l’autorisation du site et de Windows.',
      NotSupportedError:'La lecture vidéo est indisponible sur ce navigateur. Essayez Chrome ou Edge.'
    };
    return descriptions[code]||'Impossible de démarrer la caméra. Vérifiez son branchement et choisissez « Caméra par défaut » dans Administration > Réglages.';
  }
  async function acquireCamera(gen){
    const media=navigator.mediaDevices,hd={width:{ideal:1920},height:{ideal:1080}},standard={width:{ideal:1280},height:{ideal:720}};
    const selected=prefs.cameraId;
    const variants=selected?[{...hd,deviceId:{exact:selected}},{...standard,deviceId:{exact:selected}},standard,true]:[hd,standard,true];
    const retry=new Set(['OverconstrainedError','ConstraintNotSatisfiedError','NotFoundError','DevicesNotFoundError','NotReadableError','TrackStartError','AbortError']);
    let last;
    for(let i=0;i<variants.length;i++){
      if(gen!==cameraGeneration)throw new DOMException('Démarrage remplacé','AbortError');
      try{
        const stream=await media.getUserMedia({video:variants[i],audio:false});
        if(gen!==cameraGeneration){stream.getTracks().forEach(t=>t.stop());throw new DOMException('Démarrage remplacé','AbortError');}
        return {stream,fallback:!!selected&&i>=2};
      }catch(e){last=e;if(gen!==cameraGeneration||!retry.has(e?.name)||i===variants.length-1)throw e;await wait(180);}
    }
    throw last||new DOMException('Caméra indisponible','NotFoundError');
  }
  function scheduleCameraRetry(){
    clearTimeout(cameraRetryTimer);if(!guest||closing||!cameraWanted||!prefs.reconnect||activeStream||state!=='idle'||cameraRetryCount>=8)return;
    const delay=Math.min(15000,1000*2**cameraRetryCount++);$('camera-message').textContent='Caméra déconnectée. Reconnexion automatique…';
    cameraRetryTimer=setTimeout(()=>{if(!closing&&cameraWanted&&prefs.reconnect&&!activeStream&&state==='idle')initCamera(true);},delay);
  }
  async function initCamera(retrying=false){
    clearTimeout(cameraRetryTimer);if(!retrying){cameraWanted=true;cameraRetryCount=0;}if(closing)return;
    if(!db){msg('Stockage local indisponible. Rechargez la page.');return;}
    if(!guest||!publicPaired){msg('Ouvrez l’écran public depuis le DJ ICE Launcher.');return;}
    if(!navigator.mediaDevices?.getUserMedia){msg('Caméra indisponible sur ce navigateur.');return;}
    const gen=++cameraGeneration,hadCamera=!!activeStream;stopCamera();setState('starting');$('enable-camera').disabled=true;$('camera-message').textContent='Connexion à la caméra…';
    try{
      if(hadCamera)await wait(250);
      const {stream,fallback}=await acquireCamera(gen);
      if(gen!==cameraGeneration){stream.getTracks().forEach(t=>t.stop());return;}
      activeStream=stream;const cam=$('webcam');cam.srcObject=stream;cam.hidden=false;cam.style.transform=prefs.mirror?'scaleX(-1)':'';await cam.play();
      if(gen!==cameraGeneration)return;
      $('welcome').hidden=true;$('camera-tag').hidden=false;$('frame').hidden=!selectedFrame||eventOptions().mode!==1;
      for(const track of stream.getVideoTracks())track.addEventListener('ended',()=>{if(activeStream!==stream)return;stopCamera();$('camera-tag').hidden=true;$('frame').hidden=true;cam.hidden=true;$('camera-message').textContent='La caméra a été déconnectée.';if(state==='saving'||state==='result')return;clearSequence();$('welcome').hidden=false;setState('idle');scheduleCameraRetry();});
      cameraRetryCount=0;setState('ready');$('camera-message').textContent='';msg(fallback?'Caméra par défaut utilisée.':'');refreshCameras();
    }catch(e){if(gen!==cameraGeneration)return;stopCamera();$('webcam').hidden=true;$('frame').hidden=true;$('welcome').hidden=false;setState('idle');$('camera-message').textContent=cameraErrorMessage(e);msg('Caméra non activée'+(e?.name&&/^[A-Za-z]+Error$/.test(e.name)?' · '+e.name:'')+'.');refreshCameras();if((retrying||hadCamera)&&!['NotAllowedError','PermissionDeniedError','SecurityError'].includes(e?.name))scheduleCameraRetry();}
    finally{if(gen===cameraGeneration)$('enable-camera').disabled=false;}
  }
  function resetResult(){
    if(returnTimer)clearInterval(returnTimer);returnTimer=null;
    if(currentPhoto&&!currentPhoto.saved){msg('Enregistrez ou téléchargez cette photo avant de continuer.');return;}
    if(printing||$('share-dialog').open)return;
    currentPhoto=null;guestPrintCount=0;$('download-gif').hidden=true;$('share-current').hidden=true;$('photo-result').hidden=true;$('photo-result').removeAttribute('src');$('photo-result-backdrop').hidden=true;$('photo-result-backdrop').removeAttribute('src');$('result-banner').hidden=true;$('result-actions').hidden=true;$('return-time').textContent='';
    if(activeStream){$('webcam').hidden=false;$('camera-tag').hidden=false;$('frame').hidden=!selectedFrame||eventOptions().mode!==1;setState('ready');msg('');}
    else{$('welcome').hidden=false;setState('idle');scheduleCameraRetry();}
  }
  function clearSequence(){
    if(captureTimer)clearInterval(captureTimer);captureTimer=null;sequence=null;
    $('countdown').hidden=true;$('capture-progress').hidden=true;$('cancel-sequence').hidden=true;
  }
  function cancelSequence(message=''){
    clearSequence();setState(activeStream?'ready':'idle');if(!activeStream){$('welcome').hidden=false;scheduleCameraRetry();}msg(message);
  }
  function startCountdown(){
    if(publicRefreshing||state!=='ready'||$('capture').disabled||!activeStream||document.querySelector('dialog[open]'))return;
    if(selectedFrame&&(!$('frame').complete||!$('frame').naturalWidth)){msg('Le cadre n’est pas encore chargé. Réessayez.');return;}
    if(prefs.sound)tools.enableSound();
    sequence={options:eventOptions(),eventId:activeEvent.id,eventName:activeEvent.name,frame:selectedFrame,filter,shots:[]};
    beginShotCountdown();
  }
  function beginShotCountdown(){
    if(!sequence||!activeStream){cancelSequence('Caméra déconnectée. Réactivez-la.');return;}
    setState('countdown');let remaining=prefs.countdown;
    const {shots,options}=sequence;
    $('capture-progress').textContent=options.mode===6?'GIF · Préparez-vous !':'Photo '+(shots.length+1)+' sur '+options.mode;
    showCount(remaining);$('countdown').hidden=false;
    captureTimer=setInterval(()=>{remaining--;if(remaining>0){showCount(remaining);return;}clearInterval(captureTimer);captureTimer=null;$('countdown').hidden=true;takePhoto().catch(()=>cancelSequence('Impossible de créer la photo. Réessayez.'));},1000);
  }
  function showCount(value){
    const c=$('countdown');c.textContent=String(value);c.classList.remove('count-pulse');void c.offsetWidth;c.classList.add('count-pulse');
    if(prefs.sound)tools.beep('tick',prefs.volume);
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
      if(session.options.mode===1||session.options.mode===6)cropFrame(c,session.shots[0],w,h);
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
  async function composeGIF(session){
    const frames=[],f=$('frame');let logo=null;
    if(session.options.logo){logo=new Image();logo.src=session.options.logo;await logo.decode();}
    for(const shot of session.shots){
      const c=document.createElement('canvas');c.width=400;c.height=225;const ctx=c.getContext('2d',{alpha:false});
      cropFrame(ctx,shot,400,225);
      if(session.frame){if(!f.complete||!f.naturalWidth)throw Error('Cadre non chargé');ctx.drawImage(f,0,0,400,225);}
      photoBrand(ctx,400,225,session.options,logo);frames.push(c);
    }
    return tools.encodeGIF(frames,400,225,24);
  }
  async function composeStrip(session){
    if(session.shots.length<2)return '';
    let logo=null;if(session.options.logo)logo=await studio.imageFrom(session.options.logo);
    const overlay=session.frame&&$('frame').complete&&$('frame').naturalWidth?$('frame'):null;
    const c=studio.stripFromSources(session.shots,{title:session.options.caption||session.eventName,subtitle:dateLabel(session.options.date),logo,overlay});
    for(const q of [.89,.76,.60]){const data=c.toDataURL('image/jpeg',q);if(data.length<=650000)return data;}
    return '';
  }
  async function savePhoto(){
    if(!currentPhoto)return false;
    const record={...currentPhoto};delete record.saved;
    try{
      let droppedStrip=false;
      try{await put('photos',record);}catch(e){if(!record.strip||e?.name!=='QuotaExceededError')throw e;delete record.strip;await put('photos',record);delete currentPhoto.strip;droppedStrip=true;}
      currentPhoto.saved=true;await readLocal();$('save-message').textContent=droppedStrip?'Photo enregistrée. Stockage insuffisant pour la bande supplémentaire.':'Photo enregistrée sur la borne.';$('save-retry').hidden=true;$('emergency-download').hidden=true;msg('');
      if(guest)toAdmin('saved',{id:record.id});else {queueBackup([record]);if(cloudSession)syncPending();}return true;
    }catch(e){$('save-message').textContent=safeError(e);$('save-retry').hidden=false;$('emergency-download').hidden=false;msg('Photo non enregistrée : réessayez ou téléchargez-la.');return false;}
  }
  function startReturnTimer(){
    if(returnTimer)clearInterval(returnTimer);
    if(printing||$('share-dialog').open||state!=='result')return;
    let secs=prefs.preview;$('return-time').textContent='Retour automatique dans '+secs+' s';
    returnTimer=setInterval(()=>{secs--;$('return-time').textContent='Retour automatique dans '+secs+' s';if(secs<=0)resetResult();},1000);
  }
  async function takePhoto(){
    if(state!=='countdown'||!activeStream||!sequence){cancelSequence('Caméra indisponible. Réactivez-la.');return;}
    const session=sequence;setState('saving');
    session.shots.push(snapshot(session.options.mode,session.filter));
    if(prefs.flash&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const f=$('flash');f.classList.remove('pop');void f.offsetWidth;f.classList.add('pop');}
    if(prefs.sound)tools.beep('shot',prefs.volume);
    if(session.options.mode===6){
      for(let i=1;i<6;i++){await wait(240);if(!activeStream||sequence!==session){cancelSequence('GIF interrompu : caméra indisponible.');return;}session.shots.push(snapshot(6,session.filter));$('capture-progress').textContent='GIF · '+(i+1)+' / 6';}
    }else if(session.shots.length<session.options.mode){msg('Photo '+session.shots.length+' prise. Préparez-vous pour la suivante !');beginShotCountdown();return;}
    let image,gif='',strip='';
    try{image=await composePhoto(session);if(session.options.mode===6)gif=await composeGIF(session);}catch(e){cancelSequence(e.message==='Cadre non chargé'?'Le cadre n’est pas encore chargé. Réessayez.':'Impossible de créer l’image. Vérifiez la caméra, le logo ou le cadre.');return;}
    try{strip=await composeStrip(session);}catch{/* L'échec du format supplémentaire ne doit jamais faire perdre la photo. */}
    clearSequence();
    guestPrintCount=0;currentPhoto={id:uuid(),eventId:session.eventId,eventName:session.eventName,image,timestamp:Date.now(),frameUsed:session.frame?.name||'aucun',filter:session.filter,synced:false,saved:false,...(gif?{gif}:{}),...(strip?{strip}:{})};
    $('result-title').textContent=gif?'Votre GIF est prêt !':session.options.mode===1?'Super photo !':'Votre montage est prêt !';
    $('photo-result-backdrop').src=image;$('photo-result-backdrop').hidden=false;$('photo-result').src=gif||image;$('photo-result').hidden=false;$('photo-result').classList.remove('result-entrance');void $('photo-result').offsetWidth;$('photo-result').classList.add('result-entrance');
    $('webcam').hidden=true;$('frame').hidden=true;$('camera-tag').hidden=true;$('result-banner').hidden=false;$('result-actions').hidden=false;$('save-message').textContent='Enregistrement…';msg('Enregistrement de la photo…');$('retake').disabled=true;$('download-gif').hidden=!gif;
    const saved=await savePhoto();setState('result');$('retake').disabled=!saved;if(saved){startReturnTimer();}
  }
  function downloadFile(data,name){const a=document.createElement('a');a.href=data;a.download=name;document.body.append(a);a.click();a.remove();}
  function normalizePaper(v){return {remaining:Number.isInteger(v?.remaining)&&v.remaining>=0?Math.min(10000,v.remaining):null,threshold:Number.isInteger(v?.threshold)?Math.min(1000,Math.max(1,v.threshold)):10};}
  function updateGuestPrint(){
    const b=$('guest-print');b.hidden=!(guest&&state==='result'&&currentPhoto?.saved&&prefs.guestPrint);
    b.disabled=!!printing||guestPrintCount>=prefs.printLimit||paperStock?.remaining===0;
    b.textContent=paperStock?.remaining===0?'Impression indisponible':guestPrintCount>=prefs.printLimit?'Impression demandée':'Valider et imprimer';
  }
  async function refreshPaper(){
    paperStock=normalizePaper((await get('config','paperStock'))?.value);updateGuestPrint();
    if(guest)return;
    const {remaining,threshold}=paperStock;
    $('paper-status').textContent=remaining===null?'Stock non renseigné — compteur désactivé.':remaining+' feuille(s) estimée(s) restante(s).';
    if(document.activeElement!==$('paper-remaining'))$('paper-remaining').value=remaining===null?'':remaining;
    if(document.activeElement!==$('paper-threshold'))$('paper-threshold').value=threshold;
    const alert=$('paper-alert');alert.hidden=remaining===null||remaining>threshold;
    alert.textContent=remaining===0?'Papier épuisé selon le compteur : rechargez puis mettez à jour le stock.':'Stock de papier faible : '+remaining+' feuille(s) estimée(s).';
  }
  // Serialize the stock and per-photo limit in the shared IndexedDB transaction.
  function reservePrint(id,guestRequest){
    return new Promise((resolve,reject)=>{
      const t=db.transaction('config','readwrite'),store=t.objectStore('config');
      let outcome={ok:false,reason:'Stock non vérifié.'};
      const stockReq=store.get('paperStock');
      stockReq.onsuccess=()=>{
        const stock=normalizePaper(stockReq.result?.value);
        const prefsReq=store.get('prefs');
        prefsReq.onsuccess=()=>{const latest=safePrefs(prefsReq.result?.value);
        const countReq=store.get('print-count:'+id);
        countReq.onsuccess=()=>{
          const count=Number.isInteger(countReq.result?.value)?countReq.result.value:0;
          if(stock.remaining===0){outcome={ok:false,reason:'Papier épuisé selon le compteur.',stock,count};return;}
          if(guestRequest&&(!latest.guestPrint||count>=latest.printLimit)){outcome={ok:false,reason:'Limite d’impression atteinte.',stock,count};return;}
          if(stock.remaining!==null){stock.remaining--;store.put({id:'paperStock',value:stock});}
          if(guestRequest)store.put({id:'print-count:'+id,value:count+1});
          outcome={ok:true,stock,count:count+(guestRequest?1:0)};
        };};
      };
      t.oncomplete=()=>resolve(outcome);t.onabort=()=>reject(t.error||Error('Compteur indisponible'));t.onerror=()=>reject(t.error||Error('Compteur indisponible'));
    });
  }
  function printPhoto(p){ensureAdmin();requestPrint(p,false,$('gallery-print-format').value);}
  function finishPrint(){
    if(!printing)return;const job=printing;printing=null;clearTimeout(job.timeout);
    $('print-area').hidden=true;$('print-photo').removeAttribute('src');$('print-page-style').textContent='';updateGuestPrint();
    if(job.auto&&currentPhoto?.id===job.id&&state==='result')startReturnTimer();
  }
  async function requestPrint(p,auto=false,format=prefs.printFormat){
    if(printing||!isImage(p?.image)||auto&&(!prefs.guestPrint||state!=='result'||currentPhoto?.id!==p.id||!currentPhoto.saved)||!auto&&!isAdmin())return;
    if(returnTimer)clearInterval(returnTimer);returnTimer=null;
    const job=printing={id:p.id,auto,epoch:adminEpoch,timeout:null};updateGuestPrint();
    const img=$('print-photo');
    try{
      const page=await studio.printPage(p,studio.formatKey(format),prefs.printQuality);if(printing!==job)return;
      if(!auto&&(!isAdmin()||job.epoch!==adminEpoch)){finishPrint();return;}
      const [width,height]=page.mm;$('print-page-style').textContent='@media print{@page{size:'+width+'mm '+height+'mm;margin:0}#print-area{width:'+width+'mm!important;height:'+height+'mm!important}}';
      img.src=page.image;$('print-area').hidden=false;
      await img.decode();if(printing!==job)return;
      if(!auto&&(!isAdmin()||job.epoch!==adminEpoch)){finishPrint();return;}
      const reserved=await reservePrint(p.id,auto);if(printing!==job)return;
      paperStock=reserved.stock||paperStock;if(auto)guestPrintCount=reserved.count??guestPrintCount;
      if(guest)toAdmin('print-update');else {refreshPaper().catch(()=>{});notifySettings();}
      if(!reserved.ok){finishPrint();if(isAdmin())amsg(reserved.reason);else $('save-message').textContent=reserved.reason;return;}
      if(auto){$('save-message').textContent='Demande d’impression envoyée.';}
      job.timeout=setTimeout(finishPrint,120000);window.print();
    }catch{finishPrint();if(isAdmin())amsg('Impression indisponible. Vérifiez le format et votre imprimante.');else $('save-message').textContent='Impression indisponible. Demandez à DJ ICE.';}
  }
  function backupName(value){return String(value||'Evenement').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9 _-]/g,'_').trim().slice(0,65)||'Evenement';}
  function backupStatus(text){if(!guest)$('backup-status').textContent=text;}
  async function backupPermission(handle=backupHandle){try{return !!handle&&await handle.queryPermission({mode:'readwrite'})==='granted';}catch{return false;}}
  async function writeBackupPhoto(handle,p){
    if(!isImage(p.image))return;
    const dir=await handle.getDirectoryHandle(backupName(p.eventName)+'_'+backupName(p.eventId||'legacy'),{create:true});
    const base='DJICE_'+p.timestamp+'_'+backupName(p.id);
    for(const [suffix,source,ok] of [['.jpg',p.image,isImage(p.image)],['_bande.jpg',p.strip,isStrip(p.strip)],['.gif',p.gif,isGIF(p.gif)]]){
      if(!ok)continue;
      const file=await dir.getFileHandle(base+suffix,{create:true});
      const bytes=Uint8Array.from(atob(source.split(',')[1]),c=>c.charCodeAt(0));
      if((await file.getFile()).size===bytes.byteLength)continue;
      const writer=await file.createWritable();try{await writer.write(bytes);await writer.close();if((await file.getFile()).size!==bytes.byteLength)throw Error('Copie incomplète');}catch(e){try{await writer.abort();}catch{}throw e;}
    }
  }
  function queueBackup(photos){
    if(guest||!backupHandle)return Promise.resolve();
    const handle=backupHandle,generation=backupGeneration;
    backupQueue=backupQueue.catch(()=>{}).then(async()=>{
      if(generation!==backupGeneration)return;
      if(!await backupPermission(handle)){backupStatus('Autorisation nécessaire : cliquez sur Autoriser et sauvegarder. Les photos restent dans la galerie.');return;}
      try{
        backupStatus('Sauvegarde en cours dans « '+handle.name+' »…');
        for(const p of photos){if(generation!==backupGeneration)return;await writeBackupPhoto(handle,p);}
        if(generation===backupGeneration)backupStatus('Sauvegarde active : « '+handle.name+' » · dossier à jour.');
      }catch{if(generation===backupGeneration)backupStatus('Copie non terminée. Vérifiez le disque puis cliquez sur Autoriser et sauvegarder. Photos conservées dans la galerie.');}
    });
    return backupQueue;
  }
  async function restoreBackup(){
    if(guest)return;backupHandle=(await get('config','backupDirectory'))?.value||null;
    $('backup-choose').disabled=typeof window.showDirectoryPicker!=='function';
    $('backup-resume').disabled=!backupHandle;$('backup-disable').disabled=!backupHandle;
    if(backupHandle){if(await backupPermission())queueBackup(localPhotos);else backupStatus('Dossier « '+backupHandle.name+' » sélectionné ; autorisation nécessaire.');}
    else backupStatus(typeof window.showDirectoryPicker==='function'?'Aucun dossier choisi.':'Sélection de dossier indisponible ici. Utilisez le ZIP de la galerie.');
  }
  async function chooseBackup(){
    ensureAdmin();try{
      const handle=await window.showDirectoryPicker({mode:'readwrite',id:'djice-photobooth'});
      if(!await backupPermission(handle)){backupStatus('Autorisation d’écriture non accordée.');return;}
      await config('backupDirectory',handle);backupGeneration++;backupHandle=handle;
      $('backup-resume').disabled=false;$('backup-disable').disabled=false;await queueBackup((await all('photos')).filter(p=>isImage(p.image)));
    }catch(e){if(e?.name!=='AbortError')backupStatus('Dossier non accessible ici. Essayez Chrome ou Edge, ou téléchargez le ZIP.');}
  }
  async function resumeBackup(){
    ensureAdmin();if(!backupHandle)return;
    try{if(await backupHandle.requestPermission({mode:'readwrite'})!=='granted'){backupStatus('Autorisation refusée. Les photos restent dans la galerie.');return;}await queueBackup((await all('photos')).filter(p=>isImage(p.image)));}catch{backupStatus('Autorisation ou copie impossible.');}
  }
  async function disableBackup(){
    ensureAdmin();backupGeneration++;backupHandle=null;await remove('config','backupDirectory');$('backup-resume').disabled=true;$('backup-disable').disabled=true;backupStatus('Sauvegarde par dossier désactivée. Les fichiers déjà copiés sont conservés.');
  }
  window.addEventListener('afterprint',finishPrint);
  // ZIP stored method: JPEG is already compressed; no external dependency needed offline.
  const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
  function binary(n){const a=new Uint8Array(n),v=new DataView(a.buffer);return {a,u16:(o,x)=>v.setUint16(o,x,true),u32:(o,x)=>v.setUint32(o,x,true)};}
  function zipFiles(list){
    const parts=[],central=[];let offset=0,centralSize=0;
    for(const p of list.flatMap(p=>[{...p,ext:'jpg',source:p.image},...(isGIF(p.gif)?[{...p,ext:'gif',source:p.gif}]:[]),...(isStrip(p.strip)?[{...p,ext:'jpg',source:p.strip,suffix:'_bande'}]:[])])){if(p.ext==='jpg'&&!isImage(p.source))continue;const name=new TextEncoder().encode('djice_'+p.timestamp+'_'+p.id.slice(0,12)+(p.suffix||'')+'.'+p.ext);const data=Uint8Array.from(atob(p.source.split(',')[1]),c=>c.charCodeAt(0)),crc=crc32(data);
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
    const list=photosFor(selector.value),pending=list.filter(p=>p.local&&!p.synced).length;$('gallery-summary').textContent=list.length+' photo'+(list.length===1?'':'s')+' · '+pending+' à synchroniser';
    const grid=$('gallery-grid');grid.replaceChildren();
    for(const p of list.slice(0,galleryShown)){
      const card=document.createElement('article');card.className='gallery-item';
      const image=document.createElement('img');image.src=p.image;image.alt='Photo de l’événement';image.loading='lazy';const copy=document.createElement('div');copy.className='gallery-item-info';
      const date=document.createElement('small');date.textContent=new Date(p.timestamp).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})+' · '+(p.remote?'En ligne':'Local');
      const actions=document.createElement('div');actions.className='gallery-actions';
      const btn=(name,fn,cls='')=>{const b=document.createElement('button');b.type='button';b.textContent=name;b.className=cls;b.onclick=fn;return b;};
      actions.append(btn('Télécharger',()=>{ensureAdmin();downloadFile(p.image,'djice_'+p.timestamp+'.jpg');}),btn('Imprimer',()=>printPhoto(p)),btn('Supprimer',()=>deleteImage(p),'danger'));
      if(isGIF(p.gif))actions.append(btn('GIF',()=>{ensureAdmin();downloadFile(p.gif,'djice_'+p.timestamp+'.gif');}));
      if(isStrip(p.strip))actions.append(btn('Bande',()=>{ensureAdmin();downloadFile(p.strip,'djice_'+p.timestamp+'_bande.jpg');}));
      copy.append(date,actions);card.append(image,copy);grid.append(card);
    }
    if(!list.length){
      const empty=document.createElement('div');empty.className='gallery-empty';
      const mark=document.createElement('span');mark.className='empty-camera';mark.setAttribute('aria-hidden','true');
      const title=document.createElement('strong');title.textContent='Aucune photo pour cet événement';
      const hint=document.createElement('p');hint.textContent=selector.value===activeEvent?.id?'Les photos prises sur l’écran public apparaîtront ici.':'Cet événement ne contient encore aucune photo.';
      empty.append(mark,title,hint);grid.append(empty);
    }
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
    $('welcome-setting-title').value=options.welcomeTitle;$('welcome-setting-message').value=options.welcomeMessage;
    $('welcome-setting-bg').value=options.welcomeBg;$('welcome-setting-accent').value=options.welcomeAccent;$('welcome-use-logo').checked=options.welcomeLogo;
    $('welcome-setting-image').value='';$('welcome-remove-image').checked=false;$('welcome-remove-label').hidden=!options.welcomeImage;
    const bg=$('welcome-image-preview');bg.hidden=!options.welcomeImage;if(options.welcomeImage)bg.src=options.welcomeImage;else bg.removeAttribute('src');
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
    const checks=[
...$('frame-visibility-grid').querySelectorAll('input[type=checkbox]')];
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
  async function backgroundFromFile(file){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error('Image JPG, PNG ou WebP de moins de 12 Mo requise.');
    const u=URL.createObjectURL(file);
    try{const img=new Image();img.src=u;await img.decode();const k=Math.min(1,1600/img.naturalWidth,900/img.naturalHeight);const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));const ctx=c.getContext('2d',{alpha:false});ctx.drawImage(img,0,0,c.width,c.height);for(const q of [.85,.7,.5]){const data=c.toDataURL('image/jpeg',q);if(data.length<=750000)return data;}throw Error('Image trop volumineuse.');}finally{URL.revokeObjectURL(u);}
  }
  function hydratePrefs(){$('setting-print-format').value=prefs.printFormat;$('gallery-print-format').value=prefs.printFormat;$('setting-animations').checked=prefs.animations;$('setting-sound').checked=prefs.sound;$('setting-volume').value=prefs.volume;$('setting-autoprint').checked=prefs.guestPrint;$('setting-print-limit').value=String(prefs.printLimit);$('setting-print-quality').value=prefs.printQuality;$('setting-reconnect').checked=prefs.reconnect;$('setting-kiosk').checked=prefs.kiosk;$('setting-share').checked=prefs.share;$('setting-countdown').value=prefs.countdown;$('setting-preview').value=prefs.preview;$('setting-mirror').value=String(prefs.mirror);$('setting-flash').checked=prefs.flash;$('camera-select').value=prefs.cameraId;refreshCameras();}
  function refreshAdmin(){if(!isAdmin())return;renderGallery();renderEventList();hydrateEventOptions();renderCustomFrames();renderFrameVisibility();hydratePrefs();renderStats();updateSlideUI();updateCloudUI();}
  function showTab(name){if(!isAdmin())return;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===name)));document.querySelectorAll('.tab-panel').forEach(p=>p.hidden=p.id!=='tab-'+name);if(name==='gallery')renderGallery();if(name==='stats')renderStats();if(name==='frames')previewMaker();if(name==='diagnostic')runDiagnostics();if(name==='sync'&&!cloudSession&&online())prepareCloud();}
  function openAdmin(){
    if(guest||!db||$('admin-dialog').open)return;
    $('admin-dialog').show();
    unlocked=true;adminEpoch++;
    $('admin-content').hidden=false;
    amsg('');
    galleryShown=48;
    refreshAdmin();showTab('gallery');
    if(cloudSession){startCloudWatch();syncPending();}else if(online())prepareCloud();
    updatePublicUI();publicState();updateCapture();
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
        const module=await import('./booth-cloud.js?v=pro10');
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
    stopCloudWatch();cloudUnsub=cloud.watch(photos=>{if(!isAdmin())return;cloudPhotos=photos.filter(p=>isImage(p.image)&&typeof p.id==='string'&&Number.isFinite(p.timestamp));cloudWatchError=false;renderGallery();renderStats();updateCloudUI();},()=>{cloudWatchError=true;updateCloudUI();amsg('Le chargement des photos en ligne a échoué. Les photos locales restent accessibles.');});
  }
  function updateCloudUI(){
    publicState();updateShareButton();if(!isAdmin())return;
    $('cloud-state').textContent=cloudSession?(cloudWatchError?'Connecté — galerie distante indisponible':online()?'Compte connecté — sauvegarde active':'Compte connecté — attente d’Internet'):(cloudPreparing?'Préparation de la connexion sécurisée…':cloud?'Connexion Google prête. Les photos restent sur cette borne jusqu’à la connexion.':cloudLoadFailed?'Chargement de Firebase impossible : les photos restent sur cette borne.':'Non connecté : les photos restent sur cette borne.');
    $('revoke-shares').disabled=!cloudSession||!online();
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
  function makerOptions(){
    return {style:$('maker-style').value,thickness:Number($('maker-thickness').value),color:$('maker-color').value,secondary:$('maker-secondary').value,title:$('maker-title').value,subtitle:$('maker-subtitle').value,position:$('maker-position').value};
  }
  async function makerCanvas(){
    const options=makerOptions(),epoch=adminEpoch,logoData=$('maker-logo').checked?eventOptions().logo:'';
    const logo=logoData?await studio.imageFrom(logoData):null;
    if(!isAdmin()||epoch!==adminEpoch)throw Error('Administration verrouillée');
    return studio.frame(document.createElement('canvas'),options,logo);
  }
  async function previewMaker(){
    if(!isAdmin())return;const revision=++makerRevision;
    try{const source=await makerCanvas();if(revision!==makerRevision||!isAdmin())return;const c=$('maker-preview');c.width=source.width;c.height=source.height;c.getContext('2d').drawImage(source,0,0);}
    catch{if(isAdmin()&&revision===makerRevision)amsg('Aperçu du cadre indisponible.');}
  }
  async function saveMaker(){
    ensureAdmin();const name=$('maker-name').value.trim(),epoch=adminEpoch;
    if(!name)throw Error('Indiquez le nom du cadre.');
    if(customFrames.length>=40)throw Error('Maximum de 40 cadres personnalisés.');
    const c=await makerCanvas(),src=c.toDataURL('image/png');ensureAdmin();if(epoch!==adminEpoch)return;
    if(src.length>6500000)throw Error('Cadre trop volumineux.');
    await put('frames',{id:uuid(),name,src,createdAt:Date.now()});await readLocal();
    if(isAdmin()&&epoch===adminEpoch){renderCustomFrames();renderFrameVisibility();renderFrames();amsg('Votre cadre « '+name+' » a été enregistré.');}
  }
  function diagStatus(key,status,title,detail,revision){
    if(!isAdmin()||revision!==diagnosticRevision)return;
    const el=$('diag-'+key);el.dataset.status=status;el.textContent=title;$('diag-'+key+'-detail').textContent=detail;
  }
  function formatBytes(n){if(!Number.isFinite(n))return 'indisponible';return new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(n/(1024*1024))+' Mo';}
  function checkStorage(){
    return new Promise((resolve,reject)=>{
      if(!db){reject(Error('Stockage local indisponible.'));return;}
      const t=db.transaction('config','readwrite'),store=t.objectStore('config'),id='__diagnostic-'+uuid();
      store.put({id,value:'test'});store.delete(id);
      t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Écriture interrompue'));
    });
  }
  async function runDiagnostics(){
    if(!isAdmin()||$('diag-test-camera').disabled||$('diag-run').disabled)return;const revision=++diagnosticRevision,b=$('diag-run');b.disabled=true;
    const report=(...args)=>diagStatus(...args,revision);
    for(const key of ['camera','storage','cloud','offline','printer','backup'])report(key,'idle','Vérification…','Contrôle en cours.');
    const checks=[
      (async()=>{try{await refreshPaper();const test=(await get('config','printTestOK'))?.value;const r=paperStock?.remaining;report('printer',r===0?'bad':test?'ok':'warn',r===0?'Stock épuisé':test?'Tirage confirmé par DJ':'Tirage à vérifier', (r===null?'Stock non renseigné.':r+' feuille(s) estimée(s).')+(test?' Dernière confirmation : '+new Date(test).toLocaleString('fr-FR')+'.':' Imprimez une page test.'));}catch{report('printer','warn','Compteur non vérifié','Vérifiez le stockage local et faites un tirage test.');}})(),
      (async()=>{const allowed=await backupPermission();report('backup',allowed?'ok':'warn',allowed?'Dossier autorisé':'Dossier non autorisé',allowed?'Copies locales dans '+backupHandle.name:'Choisissez ou autorisez un dossier dans Réglages.');})(),
      (async()=>{try{
        if(!navigator.mediaDevices?.getUserMedia){report('camera','bad','Caméra indisponible','Navigateur sans accès à la caméra.');return;}
        const track=activeStream?.getVideoTracks?.()[0];
        if(track?.readyState==='live'&&$('webcam').readyState>=2){const settings=track.getSettings?.()||{};report('camera','ok','Caméra active',settings.width&&settings.height?settings.width+' × '+settings.height:'Flux vidéo actif.');return;}
        const devices=await navigator.mediaDevices.enumerateDevices(),count=devices.filter(d=>d.kind==='videoinput').length;
        let permission='';try{permission=(await navigator.permissions?.query({name:'camera'}))?.state||'';}catch{}
        if(permission==='denied')report('camera','bad','Autorisation refusée','Autorisez la caméra dans le navigateur ou Windows.');
        else report('camera','warn',count?count+' caméra(s) détectée(s)':'Caméra non vérifiée','Cliquez sur Tester la caméra pour confirmer le démarrage.');
      }catch{report('camera','warn','Caméra non vérifiée','Cliquez sur Tester la caméra.');}})(),
      (async()=>{try{
        await checkStorage();let detail=localPhotos.length+' photo(s) locale(s), '+localPhotos.filter(p=>!p.synced).length+' en attente.';
        let estimate;try{estimate=await navigator.storage?.estimate?.();}catch{}
        if(estimate&&Number.isFinite(estimate.quota)&&Number.isFinite(estimate.usage)){const remaining=Math.max(0,estimate.quota-estimate.usage);detail+=' Espace estimé : '+formatBytes(remaining)+' disponibles pour le site.';report('storage',remaining<50*1024*1024?'warn':'ok',remaining<50*1024*1024?'Espace faible':'Écriture réussie',detail);}
        else report('storage','ok','Écriture réussie',detail+' Capacité totale non accessible.');
      }catch{report('storage','bad','Écriture impossible','Libérez de l’espace ou exportez les photos. Ne videz pas les données du navigateur.');}})(),
      (async()=>{if(!online()){report('cloud','warn','Hors connexion','Les photos restent sur cette borne.');return;}
        if(!cloudSession||!cloud){report('cloud','warn','Non connecté','Connectez votre compte dans Synchronisation.');return;}
        try{await Promise.race([cloud.checkConnection(),wait(8000).then(()=>{throw Error('Délai dépassé');})]);report('cloud','ok','Accès Firebase vérifié','Test de lecture réussi. Aucune photo de test envoyée.');}catch{report('cloud','bad','Accès non confirmé','Vérifiez Internet et la connexion Google.');}
      })(),
      (async()=>{try{
        const cacheNames='caches' in window?await caches.keys():[],active=navigator.serviceWorker?.controller?.scriptURL?.includes('v=pro26')===true;
        const cache=cacheNames.find(k=>k==='djice-booth-pro26');let ready=false;
        if(cache){const c=await caches.open(cache);const files=['index.html','booth.js?v=pro26','booth.css?v=pro26','booth-studio.js?v=pro13','booth-tools.js?v=pro8','qr.js?v=pro8','logo.png',...BUILTIN.map(f=>f.src)];ready=(await Promise.all(files.map(f=>c.match(new URL(f,location.href))))).every(Boolean);}
        if(active&&ready)report('offline','ok','Application mise en cache','Les commandes et le stockage local restent disponibles sans réseau.');else report('offline','warn','Cache non confirmé','Laissez le site se charger en ligne avant la prestation.');
      }catch{report('offline','warn','Cache non vérifié','Vérifiez le navigateur.');}})()
    ];
    try{await Promise.allSettled(checks);}finally{if(revision===diagnosticRevision)b.disabled=false;}
  }
  async function testDiagnosticCamera(){
    ensureAdmin();if(validPublic()){amsg('Fermez l’écran public avant de tester la caméra depuis la régie.');return;}const b=$('diag-test-camera');if(b.disabled||$('diag-run').disabled){amsg('Patientez jusqu’à la fin du diagnostic.');return;}
    if(state==='starting'){amsg('La caméra est déjà en cours de démarrage. Patientez.');return;}
    const revision=++diagnosticRevision,epoch=adminEpoch;const report=(...a)=>diagStatus('camera',...a,revision);
    b.disabled=true;$('diag-run').disabled=true;report('idle','Test en cours…','Autorisez la caméra si le navigateur le demande.');
    let testStream=null;
    try{
      const active=activeStream?.getVideoTracks?.()[0];
      if(active?.readyState==='live'&&$('webcam').readyState>=2){const s=active.getSettings?.()||{};report('ok','Caméra active',s.width&&s.height?s.width+' × '+s.height:'Flux actif.');return;}
      if(!navigator.mediaDevices?.getUserMedia)throw new DOMException('Caméra indisponible','NotSupportedError');
      const gen=cameraGeneration;const acquired=await acquireCamera(gen);testStream=acquired.stream;
      if(epoch!==adminEpoch||!isAdmin()||gen!==cameraGeneration)return;
      const track=testStream.getVideoTracks()[0];if(!track||track.readyState!=='live')throw new DOMException('Flux inaccessible','NotReadableError');
      const settings=track.getSettings?.()||{};report('ok','Caméra accessible',(settings.width&&settings.height?settings.width+' × '+settings.height+'. ':'')+'Le flux de test va être refermé. Aucune photo prise.');
    }catch(e){report('bad','Test caméra échoué',cameraErrorMessage(e));}
    finally{if(testStream)testStream.getTracks().forEach(t=>t.stop());b.disabled=false;$('diag-run').disabled=false;}
  }
  function renderStats(){
    if(!isAdmin())return;
    const list=allEvents(),sel=$('stats-event'),old=sel.value;sel.replaceChildren();for(const e of list)sel.append(new Option(e.name,e.id));
    sel.value=list.some(e=>e.id===old)?old:activeEvent?.id||list[0]?.id||'';
    const photos=photosFor(sel.value);$('stats-total').textContent=photos.length;$('stats-synced').textContent=photos.filter(p=>p.remote||p.synced).length;$('stats-local').textContent=photos.filter(p=>p.local&&!p.synced&&!p.remote).length;$('stats-gif').textContent=photos.filter(p=>isGIF(p.gif)).length;
    const frames=new Map();for(const p of photos){const name=p.frameUsed&&p.frameUsed!=='aucun'?p.frameUsed:'Sans cadre';frames.set(name,(frames.get(name)||0)+1);}
    const rows=$('stats-frames');rows.replaceChildren();for(const [name,count] of [...frames].sort((a,b)=>b[1]-a[1]).slice(0,10))rows.append(makeListRow(name,count+' photo(s)',[]));if(!frames.size)rows.textContent='Aucune photo pour cet événement.';
  }
  function updateSlideUI(){
    if(!isAdmin())return;$('slideshow-stop').hidden=!slide;$('slideshow-start').disabled=!!slide;$('slideshow-status').textContent=slide?'Diaporama actif : '+slide.name:'';
  }
  function sendSlide(){
    if(!slide)return;if(slide.win.closed){stopSlideshow();return;}
    const list=localPhotos.filter(p=>p.eventId===slide.eventId).sort((a,b)=>a.timestamp-b.timestamp);
    if(list.length)slide.index=(slide.index+1)%list.length;
    slide.channel.postMessage({type:'slide',name:slide.name,image:list[slide.index]?.image||''});
  }
  function startSlideshow(){
    ensureAdmin();if(slide||!activeEvent)return;
    if(!('BroadcastChannel' in window)){amsg('Diaporama indisponible sur ce navigateur.');return;}
    if(!confirm('Projeter les photos locales de « '+activeEvent.name+' » sur un autre écran ? Assurez-vous de l’accord des invités.'))return;
    const token=uuid()+uuid(),url=new URL('diaporama.html',location.href);url.hash=token;
    const win=window.open(url.href,'DJICE-diaporama','popup,width=1000,height=650');if(!win){amsg('Autorisez les fenêtres pop-up pour ouvrir le diaporama.');return;}
    const channel=new BroadcastChannel('djice-slide-'+token);
    slide={win,channel,eventId:activeEvent.id,name:activeEvent.name,index:-1,timer:null};
    channel.onmessage=({data})=>{if(data?.type==='ready')sendSlide();};slide.timer=setInterval(sendSlide,5000);updateSlideUI();amsg('Diaporama ouvert : déplacez la fenêtre sur le deuxième écran.');
  }
  function stopSlideshow(){if(slide){clearInterval(slide.timer);slide.channel.postMessage({type:'stop'});slide.channel.close();slide=null;}updateSlideUI();}
  function clearShare(){
    clearTimeout(shareTimeout);shareTimeout=null;shareRequest++;shareLink='';$('share-qr').hidden=true;$('share-qr').width=1;$('share-copy').hidden=true;$('share-status').textContent='';
    if(currentPhoto?.saved&&state==='result')startReturnTimer();
  }
  async function requestQR(){
    if(state!=='result'||!currentPhoto?.saved||!prefs.share||!canShare()||!online()||$('share-dialog').open)return;
    if(!confirm('Créer un lien temporaire pour cette photo ? Toute personne possédant le lien pourra la télécharger pendant 15 minutes.'))return;
    const photo=currentPhoto,request=++shareRequest;
    if(returnTimer)clearInterval(returnTimer);returnTimer=null;$('return-time').textContent='';$('share-status').textContent='Création du lien chiffré…';showDialog('share-dialog');shareTimeout=setTimeout(()=>closeDialog('share-dialog'),90000);
    try{
      const url=await requestGuestShare(photo.id);
      if(request!==shareRequest||!$('share-dialog').open)return;
      shareLink=url;window.DJICEQR($('share-qr'),shareLink);$('share-qr').hidden=false;$('share-copy').hidden=false;$('share-status').textContent='Scannez ce code pour télécharger votre photo JPEG.';
    }catch(e){if(request===shareRequest)$('share-status').textContent=e?.code==='permission-denied'?'Partage QR non activé dans Firebase. Demandez à DJ ICE de suivre les instructions dans Synchronisation.':'Impossible de créer le lien. Vérifiez Internet et la connexion de la borne.';}
  }
  function exportSettings(){
    ensureAdmin();const backup={format:'djice-booth-settings-v1',prefs:{...prefs,cameraId:''},activeEvent:activeEvent?.id,events:events.map(e=>({id:e.id,name:e.name,createdAt:e.createdAt,options:eventOptions(e)})),frames:customFrames.map(f=>({id:f.id,name:f.name,src:f.src,createdAt:f.createdAt}))};
    const blob=new Blob([JSON.stringify(backup)],{type:'application/json'});if(blob.size>100*1024*1024){amsg('Sauvegarde supérieure à 100 Mo. Réduisez la taille des cadres avant export.');return;}const url=URL.createObjectURL(blob);downloadFile(url,'DJ_ICE_reglages_'+new Date().toISOString().slice(0,10)+'.json');setTimeout(()=>URL.revokeObjectURL(url),60000);amsg('Sauvegarde des réglages exportée (sans photos ni identifiants).');
  }
  function validateBackup(data){
    const idOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
    if(data?.format!=='djice-booth-settings-v1'||!Array.isArray(data.events)||!Array.isArray(data.frames)||data.events.length>500||data.frames.length>40)throw Error('Fichier de réglages DJ ICE invalide.');
    const importedEvents=data.events.map(e=>{if(!idOK(e?.id)||typeof e.name!=='string'||!e.name.trim()||e.name.length>80)throw Error('Événement invalide.');return {id:e.id,name:e.name.trim(),createdAt:Number.isFinite(e.createdAt)?e.createdAt:Date.now(),options:eventOptions(e)};});
    const frames=data.frames.map(f=>{if(!idOK(f?.id)||BUILTIN.some(b=>b.id===f.id)||typeof f.name!=='string'||!f.name.trim()||f.name.length>60||typeof f.src!=='string'||f.src.length>6500000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(f.src))throw Error('Cadre importé invalide.');return {id:f.id,name:f.name.trim(),src:f.src,createdAt:Number.isFinite(f.createdAt)?f.createdAt:Date.now()};});
    if(new Set(importedEvents.map(e=>e.id)).size!==importedEvents.length||new Set(frames.map(f=>f.id)).size!==frames.length||new Set([...customFrames,...frames].map(f=>f.id)).size>40)throw Error('Cadres ou événements en double ou trop nombreux.');
    return {events:importedEvents,frames,prefs:safePrefs({...data.prefs,cameraId:prefs.cameraId,autoPrint:false,guestPrint:false,share:false,kiosk:false}),activeId:importedEvents.some(e=>e.id===data.activeEvent)?data.activeEvent:activeEvent?.id};
  }
  async function importSettings(file){
    ensureAdmin();const epoch=adminEpoch;if(!file||file.size>100*1024*1024)throw Error('Sauvegarde de moins de 100 Mo requise.');
    let parsed;try{parsed=JSON.parse(await file.text());}catch{throw Error('Fichier JSON invalide.');}
    const data=validateBackup(parsed);ensureAdmin();if(adminEpoch!==epoch)return;
    if(!confirm('Importer '+data.events.length+' événement(s) et '+data.frames.length+' cadre(s) ? Les réglages correspondants seront remplacés. Aucune photo ni aucun code ne sera supprimé.'))return;
    await new Promise((resolve,reject)=>{
      const t=db.transaction(['events','frames','config'],'readwrite');
      for(const e of data.events)t.objectStore('events').put(e);for(const f of data.frames)t.objectStore('frames').put(f);
      t.objectStore('config').put({id:'prefs',value:data.prefs});if(data.activeId)t.objectStore('config').put({id:'activeEvent',value:data.activeId});
      t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Import interrompu'));
    });
    prefs=data.prefs;activeEvent=data.activeId?{id:data.activeId}:activeEvent;setFrame(null);await readLocal();eventAppearance();$('webcam').style.transform=prefs.mirror?'scaleX(-1)':'';refreshAdmin();notifySettings();amsg('Réglages importés. Impression, QR et mode borne à réactiver manuellement.');
  }
  function bindForm(id,fn){$(id).addEventListener('submit',async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button[type=submit]');button.disabled=true;try{await fn();}catch(err){amsg(err?.message&&err.message.length<140?err.message:safeError(err));}finally{button.disabled=false;}});}
  function bind(){
    bindPublicBridge();
    $('public-open').onclick=openPublic;$('public-close').onclick=closePublic;
    for(const id of ['frames-dialog','filters-dialog','share-dialog'])$(id).addEventListener('close',()=>{if(publicSettingsPending)schedulePublicSettings();});
    $('frame-maker-form').addEventListener('input',()=>previewMaker());
    bindForm('frame-maker-form',saveMaker);
    $('maker-download').onclick=async()=>{try{ensureAdmin();const c=await makerCanvas();downloadFile(c.toDataURL('image/png'),'DJ_ICE_cadre.png');amsg('Cadre PNG téléchargé.');}catch(e){amsg(safeError(e));}};
    $('paper-form').onsubmit=async e=>{e.preventDefault();ensureAdmin();const remaining=Number($('paper-remaining').value),threshold=Number($('paper-threshold').value);if(!$('paper-form').reportValidity())return;try{await config('paperStock',normalizePaper({remaining,threshold}));await refreshPaper();amsg('Stock de papier mis à jour.');}catch{amsg('Stock non enregistré.');}};
    $('paper-disable').onclick=async()=>{ensureAdmin();await config('paperStock',{remaining:null,threshold:paperStock?.threshold||10});await refreshPaper();};
    $('backup-choose').onclick=chooseBackup;$('backup-resume').onclick=resumeBackup;$('backup-disable').onclick=()=>disableBackup().catch(()=>backupStatus('Impossible de désactiver le dossier.'));
    $('guest-print').onclick=()=>requestPrint(currentPhoto,true);
    $('diag-print-ok').onclick=async()=>{ensureAdmin();if(!confirm('Avez-vous réellement vérifié le tirage papier et les bords ?'))return;await config('printTestOK',Date.now());runDiagnostics();};
    $('diag-run').onclick=runDiagnostics;$('diag-test-camera').onclick=testDiagnosticCamera;
    $('diag-print').onclick=()=>{ensureAdmin();if(!confirm('Ouvrir une page test dans le format d’impression par défaut ? Vous pourrez annuler dans la boîte d’impression.'))return;requestPrint({id:'diagnostic-test',image:studio.testImage(),eventName:'Test d’impression'},false,prefs.printFormat);};
    $('enable-camera').onclick=()=>{if(prefs.sound)tools.enableSound();initCamera();};
    navigator.mediaDevices?.addEventListener?.('devicechange',()=>{if(guest&&cameraWanted&&!activeStream&&state==='idle'&&prefs.reconnect){cameraRetryCount=0;scheduleCameraRetry();}});
    $('share-current').onclick=requestQR;$('share-close').onclick=()=>closeDialog('share-dialog');$('share-dialog').addEventListener('close',clearShare);
    $('share-copy').onclick=async()=>{if(!shareLink)return;try{await navigator.clipboard.writeText(shareLink);$('share-status').textContent='Lien copié.';}catch{$('share-status').textContent='Copie indisponible. Scannez le QR code.';}};
    $('download-gif').onclick=()=>{if(state==='result'&&isGIF(currentPhoto?.gif))downloadFile(currentPhoto.gif,'DJ_ICE_'+currentPhoto.timestamp+'.gif');};
    $('stats-event').onchange=renderStats;$('slideshow-start').onclick=startSlideshow;$('slideshow-stop').onclick=()=>{ensureAdmin();stopSlideshow();};
    $('export-settings').onclick=exportSettings;bindForm('import-settings-form',async()=>{await importSettings($('import-settings-file').files[0]);$('import-settings-form').reset();});
    $('test-sound').onclick=()=>{ensureAdmin();tools.enableSound();setTimeout(()=>tools.beep('tick',Number($('setting-volume').value)),100);};
    bindForm('share-settings-form',async()=>{ensureAdmin();const enable=$('setting-share').checked;if(enable&&!confirm('Activer le partage volontaire de photos par lien chiffré ? Les règles Firebase doivent être configurées au préalable.')){$('setting-share').checked=prefs.share;return;}prefs=safePrefs({...prefs,share:enable});await config('prefs',prefs);updateShareButton();amsg(enable?'Partage activé sur cette borne. Vérifiez les règles Firebase avec une photo test.':'Partage désactivé sur cette borne.');});
    $('revoke-shares').onclick=async()=>{ensureAdmin();if(!cloudSession||!online()||!confirm('Révoquer tous les liens temporaires ? Les photos d’origine seront conservées.'))return;const b=$('revoke-shares');b.disabled=true;try{const n=await cloud.revokeShares();amsg(n+' lien(s) révoqué(s).');}catch{amsg('Révocation non confirmée. Vérifiez les règles de partage Firebase.');}finally{b.disabled=false;}};
    $('capture').onclick=startCountdown;$('cancel-sequence').onclick=()=>{if(state==='countdown')cancelSequence();};$('retake').onclick=resetResult;
    $('save-retry').onclick=async()=>{if(await savePhoto()){$('retake').disabled=false;updateShareButton();startReturnTimer();}};
    $('emergency-download').onclick=()=>{if(!currentPhoto)return;downloadFile(currentPhoto.image,'djice_photo_recuperee.jpg');if(confirm('Photo téléchargée. Avez-vous vérifié le fichier avant de revenir à la caméra ?')){currentPhoto.saved=true;resetResult();}};
    $('frames-open').onclick=()=>{renderFrames();showDialog('frames-dialog');};$('filters-open').onclick=()=>{renderFilters();showDialog('filters-dialog');};
    document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>closeDialog(b.dataset.close));
    $('welcome-fullscreen').onclick=$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else msg('Plein écran non pris en charge : utilisez le mode plein écran du navigateur.');}catch{msg('Plein écran indisponible.');}};
    $('admin-dialog').addEventListener('cancel',e=>e.preventDefault());
    $('admin-dialog').addEventListener('close',()=>{if(!guest&&db){unlocked=false;openAdmin();}});
    document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
    $('gallery-event').onchange=()=>{galleryShown=48;renderGallery();};$('gallery-more').onclick=()=>{galleryShown+=48;renderGallery();};
    $('download-zip').onclick=async()=>{try{ensureAdmin();const list=photosFor($('gallery-event').value);if(!list.length){amsg('Aucune photo à télécharger.');return;}const button=$('download-zip');button.disabled=true;amsg('Préparation de l’archive…');await wait(30);try{const blob=zipFiles(list),url=URL.createObjectURL(blob);downloadFile(url,'djice_'+($('gallery-event').value||'photos').slice(0,30)+'.zip');setTimeout(()=>URL.revokeObjectURL(url),60000);amsg('Archive préparée. Vérifiez votre téléchargement.');}finally{button.disabled=false;}}catch(e){amsg('Impossible de créer le ZIP. Téléchargez les photos séparément.');}};
    bindForm('event-form',async()=>{ensureAdmin();const name=$('new-event-name').value.trim();if(!name)return;if(currentPhoto&&!currentPhoto.saved){amsg('Enregistrez d’abord la photo en cours.');return;}await createEvent(name);$('event-form').reset();eventAppearance();renderEventList();hydrateEventOptions();renderFrameVisibility();renderGallery();$('gallery-event').value=activeEvent.id;renderGallery();amsg('Nouvel événement créé et actif.');});
    bindForm('event-settings-form',async()=>{
      ensureAdmin();const id=activeEvent.id,epoch=adminEpoch,old=eventOptions();
      const mode=Number($('event-mode').value),caption=$('event-caption').value.trim().slice(0,60),date=$('event-date').value;
      const file=$('event-logo').files[0],drop=$('event-logo-remove').checked;
      const welcomeTitle=$('welcome-setting-title').value.trim(),welcomeMessage=$('welcome-setting-message').value.trim(),welcomeBg=$('welcome-setting-bg').value,welcomeAccent=$('welcome-setting-accent').value,welcomeLogo=$('welcome-use-logo').checked;
      const bgFile=$('welcome-setting-image').files[0],bgDrop=$('welcome-remove-image').checked;
      const logo=file?await logoFromFile(file):drop?'':old.logo, welcomeImage=bgFile?await backgroundFromFile(bgFile):bgDrop?'':old.welcomeImage;
      await saveEventOptions({mode,caption,date,logo,welcomeTitle,welcomeMessage,welcomeBg,welcomeAccent,welcomeLogo,welcomeImage},id,epoch);if(isAdmin()&&adminEpoch===epoch){hydrateEventOptions();amsg('Personnalisation enregistrée pour cet événement.');}
    });
    $('frame-visibility-grid').onchange=updateVisibleCount;
    for(const [id,checked] of [['frames-show-all',true],['frames-hide-all',false]])$(id).onclick=()=>{ensureAdmin();$('frame-visibility-grid').querySelectorAll('input[type=checkbox]').forEach(c=>c.checked=checked);updateVisibleCount();};
    bindForm('frame-visibility-form',async()=>{
      ensureAdmin();const epoch=adminEpoch,id=activeEvent.id;
      const hiddenFrames=[...$('frame-visibility-grid').querySelectorAll('input[type=checkbox]')].filter(c=>!c.checked).map(c=>c.value);
      await saveEventOptions({hiddenFrames},id,epoch);if(isAdmin()&&adminEpoch===epoch){renderFrameVisibility();amsg('Cadres disponibles enregistrés pour cet événement.');}
    });
    bindForm('frame-form',async()=>{ensureAdmin();const file=$('new-frame-file').files[0],name=$('new-frame-name').value.trim();if(!file||!name)return;await addCustomFrame(file,name);$('frame-form').reset();amsg('Cadre ajouté sur cette borne.');});
    bindForm('settings-form',async()=>{ensureAdmin();const changed=prefs.cameraId!==$('camera-select').value;const autoPrint=$('setting-autoprint').checked,kiosk=$('setting-kiosk').checked;if(autoPrint&&!prefs.autoPrint&&!confirm('Activer l’impression après validation des invités ? Testez d’abord votre imprimante.')){$('setting-autoprint').checked=false;return;}
      prefs=safePrefs({...prefs,countdown:Number($('setting-countdown').value),preview:Number($('setting-preview').value),mirror:$('setting-mirror').value==='true',flash:$('setting-flash').checked,cameraId:$('camera-select').value,animations:$('setting-animations').checked,sound:$('setting-sound').checked,volume:Number($('setting-volume').value),autoPrint,guestPrint:autoPrint,printLimit:Number($('setting-print-limit').value),printQuality:$('setting-print-quality').value,reconnect:$('setting-reconnect').checked,kiosk,printFormat:$('setting-print-format').value});await config('prefs',prefs);$('gallery-print-format').value=prefs.printFormat;applyPrefs();$('webcam').style.transform=prefs.mirror?'scaleX(-1)':'';if(changed&&activeStream)await initCamera();amsg('Réglages enregistrés.');});
    $('google-login').onclick=()=>connectCloud('google');bindForm('email-login',()=>connectCloud('email',$('cloud-email').value,$('cloud-password').value));
    $('cloud-logout').onclick=()=>{ensureAdmin();disconnectCloud();};$('cloud-sync').onclick=()=>{ensureAdmin();syncPending();startCloudWatch();};
    window.addEventListener('online',()=>{updateHeader();updateCloudUI();if(cloudSession)syncPending();else if(isAdmin())prepareCloud();});
    window.addEventListener('offline',()=>{updateHeader();updateCloudUI();});
    document.addEventListener('keydown',e=>{if(e.code==='Space'&&!document.querySelector('dialog[open]')&&!['INPUT','SELECT','TEXTAREA','BUTTON'].includes(document.activeElement?.tagName)&&state==='ready'){e.preventDefault();startCountdown();}});
    $('webcam').addEventListener('loadeddata',updateCapture);
    window.addEventListener('pagehide',()=>{closing=true;cameraWanted=false;clearTimeout(cameraRetryTimer);cameraGeneration++;clearSequence();stopSlideshow();stopCamera();stopCloudWatch();});
  }
  async function start(){
    bind();
    if(guest){
      $('admin-dialog').inert=true;$('admin-dialog').hidden=true;
      $('booth-start-status').textContent='Connexion à la régie DJ ICE…';
      try{await waitForAdmin();}catch{$('booth-start-status').textContent='Écran public non connecté. Ouvrez-le depuis le DJ ICE Launcher.';return;}
    }
    renderFrames();renderFilters();
    try{
      db=await openDB();if(!guest)navigator.storage?.persist?.().catch(()=>{});prefs=safePrefs((await get('config','prefs'))?.value);
      const activeId=(await get('config','activeEvent'))?.value;activeEvent=activeId?{id:activeId}:null;await readLocal();
      if(!activeEvent&&!guest)await createEvent('Soirée DJ ICE');
      if(!activeEvent)throw Error('Aucun événement actif');
      updateHeader();eventAppearance();updateCapture();await refreshPaper();
      if(!guest){document.title='DJ ICE | Administration Photobooth';openAdmin();await restoreBackup();}
      else {document.title='DJ ICE | Écran public Photobooth';msg('Touchez « Activer la caméra » pour commencer.');}
      document.documentElement.classList.add('booth-ready');
      if(publicSettingsPending)schedulePublicSettings();
    }catch(e){$('booth-start-status').textContent='Stockage local indisponible. Utilisez un navigateur normal et vérifiez l’espace disponible.';$('enable-camera').disabled=true;}
    if('serviceWorker' in navigator){navigator.serviceWorker.register('./sw.js?v=pro26').catch(()=>{/* Le stockage des photos reste local même sans le cache de l’application. */});}
  }
  start().catch(()=>{$('booth-start-status').textContent='Le Photobooth n’a pas pu démarrer.';});
})();


