import {firebaseConfig} from './firebase-config.js?v=pro4';
const status=document.getElementById('photo-status');
try{
  const match=location.hash.match(/^#([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/);
  if(!match)throw Error('Lien incomplet');
  const [,id,secret]=match;
  const [{initializeApp},{getFirestore,doc,getDocFromServer}]=await Promise.all([import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),import('https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js')]);
  const db=getFirestore(initializeApp(firebaseConfig));
  const snap=await getDocFromServer(doc(db,'photoShares',id));if(!snap.exists())throw Error('Lien expiré');
  const data=snap.data();if(!data.expiresAt||data.expiresAt.toMillis()<=Date.now())throw Error('Lien expiré');
  const image=await window.BoothTools.decryptPhoto(id,secret,data.iv,data.ciphertext);
  const img=document.getElementById('shared-photo'),btn=document.getElementById('shared-download');img.src=image;img.hidden=false;btn.href=image;btn.hidden=false;status.textContent='Votre photo est prête !';
}catch(e){status.textContent='Lien invalide, expiré ou indisponible. Demandez un nouveau QR code à DJ ICE.';}
