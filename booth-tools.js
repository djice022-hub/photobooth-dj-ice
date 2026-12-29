'use strict';
(()=>{
  const toB64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);};
  const fromB64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  const url64=a=>toB64(a).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const unurl=s=>fromB64(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'='));
  // Only encrypted JPEG bytes leave the booth for the optional, short-lived sharing feature.
  async function encryptPhoto(image){
    if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image)||image.length>650000)throw Error('Image non compatible avec le partage.');
    const id=url64(crypto.getRandomValues(new Uint8Array(24))),raw=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
    const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(id)},key,fromB64(image.split(',')[1]));
    return {id,secret:url64(raw),iv:toB64(iv),ciphertext:toB64(new Uint8Array(encrypted))};
  }
  async function decryptPhoto(id,secret,iv,ciphertext){
    if(!/^[A-Za-z0-9_-]{32}$/.test(id)||!/^[A-Za-z0-9_-]{43}$/.test(secret)||!/^[A-Za-z0-9+/]{16}$/.test(iv)||typeof ciphertext!=='string'||ciphertext.length>700000||!/^[A-Za-z0-9+/=]+$/.test(ciphertext))throw Error('Données invalides');
    const key=await crypto.subtle.importKey('raw',unurl(secret),'AES-GCM',false,['decrypt']);
    const raw=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64(iv),additionalData:new TextEncoder().encode(id)},key,fromB64(ciphertext)));
    if(raw[0]!==255||raw[1]!==216)throw Error('Image invalide');
    return 'data:image/jpeg;base64,'+toB64(raw);
  }
  // GIF89a, fixed 256-colour RGB332 palette, literal LZW codes with periodic resets.
  // This keeps encoding bounded and works offline without any external libraries.
  function encodeGIF(frames,width=400,height=225,delay=22){
    if(!frames.length||frames.length>12||width>640||height>480)throw Error('GIF invalide');
    const data=[],u8=n=>data.push(n&255),u16=n=>{u8(n);u8(n>>8);},ascii=s=>{for(const c of s)u8(c.charCodeAt(0));};
    ascii('GIF89a');u16(width);u16(height);u8(0xf7);u8(0);u8(0);
    for(let i=0;i<256;i++){u8(Math.round((i>>5)*255/7));u8(Math.round(((i>>2)&7)*255/7));u8(Math.round((i&3)*255/3));}
    u8(0x21);u8(0xff);u8(11);ascii('NETSCAPE2.0');u8(3);u8(1);u16(0);u8(0);
    for(const frame of frames){
      const ctx=frame.getContext('2d'),pixels=ctx.getImageData(0,0,width,height).data;
      u8(0x21);u8(0xf9);u8(4);u8(4);u16(delay);u8(0);u8(0);
      u8(0x2c);u16(0);u16(0);u16(width);u16(height);u8(0);u8(8);
      const packed=[];let bits=0,buf=0,run=0;
      const code=v=>{buf|=v<<bits;bits+=9;while(bits>=8){packed.push(buf&255);buf>>>=8;bits-=8;}};
      code(256);
      for(let i=0;i<pixels.length;i+=4){
        if(run===200){code(256);run=0;}
        code((pixels[i]&224)|((pixels[i+1]&224)>>3)|(pixels[i+2]>>6));run++;
      }
      code(257);if(bits)packed.push(buf&255);
      for(let i=0;i<packed.length;i+=255){const chunk=packed.slice(i,i+255);u8(chunk.length);data.push(...chunk);}u8(0);
    }
    u8(0x3b);
    return 'data:image/gif;base64,'+toB64(Uint8Array.from(data));
  }
  let audio;
  function enableSound(){try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;audio||=new Audio();if(audio.state==='suspended')audio.resume().catch(()=>{});}catch{}}
  function beep(kind,volume){
    if(!audio||audio.state!=='running'||volume<=0)return;
    const t=audio.currentTime,osc=audio.createOscillator(),gain=audio.createGain();osc.type='sine';osc.frequency.setValueAtTime(kind==='shot'?1120:680,t);
    osc.frequency.exponentialRampToValueAtTime(kind==='shot'?440:610,t+.14);gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(Math.max(.001,volume/100*.14),t+.009);gain.gain.exponentialRampToValueAtTime(.0001,t+.16);
    osc.connect(gain);gain.connect(audio.destination);osc.start(t);osc.stop(t+.18);
  }
  window.BoothTools={encryptPhoto,decryptPhoto,encodeGIF,enableSound,beep};
})();
