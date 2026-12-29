import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import {getAuth,setPersistence,inMemoryPersistence,GoogleAuthProvider,signInWithPopup,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js';
import {getFirestore,collection,query,orderBy,limit,getDocsFromServer,onSnapshot,doc,setDoc,deleteDoc} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';
import {firebaseConfig} from './firebase-config.js';
const app=initializeApp(firebaseConfig), auth=getAuth(app), db=getFirestore(app), photos=collection(db,'photos');
export async function connect(method,email,password){
  await setPersistence(auth,inMemoryPersistence);
  if(method==='google')await signInWithPopup(auth,new GoogleAuthProvider());
  else await signInWithEmailAndPassword(auth,email,password);
  try{await getDocsFromServer(query(photos,limit(1)));}
  catch(e){await signOut(auth);throw e;}
}
export async function disconnect(){await signOut(auth);}
export function watch(cb,onError){
  return onSnapshot(query(photos,orderBy('timestamp','desc')),snapshot=>{
    cb(snapshot.docs.map(d=>{
      const v=d.data();
      return {id:d.id,image:v.image,timestamp:typeof v.timestamp==='number'?v.timestamp:v.timestamp?.toMillis?.(),frameUsed:typeof v.frameUsed==='string'?v.frameUsed:'',eventId:typeof v.eventId==='string'?v.eventId:'legacy',eventName:typeof v.eventName==='string'?v.eventName:'Anciennes photos',filter:typeof v.filter==='string'?v.filter:'color'};
    }));
  },onError);
}
export function save(p){
  if(!auth.currentUser)return Promise.reject(Error('Connexion requise'));
  return setDoc(doc(photos,p.id),{image:p.image,timestamp:p.timestamp,frameUsed:p.frameUsed||'',eventId:p.eventId,eventName:p.eventName,filter:p.filter||'color'});
}
export function erase(id){if(!auth.currentUser)return Promise.reject(Error('Connexion requise'));return deleteDoc(doc(photos,id));}
