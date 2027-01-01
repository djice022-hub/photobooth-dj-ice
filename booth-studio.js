'use strict';
(()=>{
  const FORMATS={
    standard:{label:'10 × 15 cm (4 × 6 pouces) — paysage',mm:[152.4,101.6],px:[1800,1200]},
    square:{label:'10 × 10 cm — carré',mm:[100,100],px:[1200,1200]},
    strip:{label:'5 × 15 cm — bande',mm:[50,150],px:[600,1800]},
    strips:{label:'10 × 15 cm (4 × 6 pouces) — deux bandes à découper',mm:[101.6,152.4],px:[1200,1800]}
  };
  const formatKey=key=>Object.prototype.hasOwnProperty.call(FORMATS,key)?key:'standard';
  const create=(w,h)=>{const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;return canvas;};
  const imageFrom=async src=>{const img=new Image();img.src=src;await img.decode();return img;};
  const dims=img=>[img.naturalWidth||img.videoWidth||img.width,img.naturalHeight||img.videoHeight||img.height];
  function contain(c,img,x,y,w,h){
    const [sw,sh]=dims(img);if(!sw||!sh)throw Error('Image non disponible.');
    const k=Math.min(w/sw,h/sh),dw=sw*k,dh=sh*k;c.drawImage(img,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
    return [x+(w-dw)/2,y+(h-dh)/2,dw,dh];
  }
  // Impression à fond perdu : rogner au centre plutôt que créer des marges.
  function cover(c,img,x,y,w,h){
    const [sw,sh]=dims(img);if(!sw||!sh||!w||!h)throw Error('Image non disponible.');
    const ratio=w/h,sourceRatio=sw/sh;
    let sx=0,sy=0,cw=sw,ch=sh;
    if(sourceRatio>ratio){cw=sh*ratio;sx=(sw-cw)/2;}
    else if(sourceRatio<ratio){ch=sw/ratio;sy=(sh-ch)/2;}
    c.drawImage(img,sx,sy,cw,ch,x,y,w,h);
  }
  function text(c,value,x,y,width,size,color='#e7bf83',weight='600'){
    if(!value)return;value=String(value).slice(0,100);c.fillStyle=color;c.textAlign='center';c.textBaseline='middle';
    let n=size;do{c.font=weight+' '+n+'px system-ui, sans-serif';if(c.measureText(value).width<=width)break;n-=1;}while(n>12);
    c.fillText(value,x,y,width);
  }
  function frame(canvas,options={},logo=null){
    canvas.width=1600;canvas.height=900;const c=canvas.getContext('2d'),w=1600,h=900;
    const validColor=(x,d)=>typeof x==='string'&&/^#[a-f0-9]{6}$/i.test(x)?x:d;
    const a=validColor(options.color,'#d7ad64'),b=validColor(options.secondary,'#fff0cc'),th=Math.min(54,Math.max(8,Number(options.thickness)||24));
    const style=['elegant','modern','party','botanical'].includes(options.style)?options.style:'elegant';
    c.clearRect(0,0,w,h);c.lineJoin='round';c.lineCap='round';
    if(style==='elegant'){
      c.strokeStyle=a;c.lineWidth=th;c.strokeRect(th/2,th/2,w-th,h-th);
      c.strokeStyle=b;c.lineWidth=3;c.strokeRect(th+11,th+11,w-2*(th+11),h-2*(th+11));
      for(const [x,y,sx,sy] of [[th+23,th+23,1,1],[w-th-23,th+23,-1,1],[th+23,h-th-23,1,-1],[w-th-23,h-th-23,-1,-1]]){
        c.save();c.translate(x,y);c.scale(sx,sy);c.strokeStyle=a;c.lineWidth=5;c.beginPath();c.moveTo(0,96);c.lineTo(0,0);c.lineTo(96,0);c.stroke();
        c.lineWidth=2;c.beginPath();c.moveTo(15,76);c.bezierCurveTo(15,15,50,15,76,15);c.stroke();c.restore();
      }
    }else if(style==='modern'){
      for(const [x,y,sx,sy] of [[th,th,1,1],[w-th,th,-1,1],[th,h-th,1,-1],[w-th,h-th,-1,-1]]){
        c.save();c.translate(x,y);c.scale(sx,sy);c.strokeStyle=a;c.lineWidth=th;c.beginPath();c.moveTo(0,145);c.lineTo(0,0);c.lineTo(145,0);c.stroke();
        c.strokeStyle=b;c.lineWidth=5;c.beginPath();c.moveTo(th+14,105);c.lineTo(th+14,th+14);c.lineTo(105,th+14);c.stroke();c.restore();
      }
    }else if(style==='party'){
      c.strokeStyle=a;c.lineWidth=th*.65;c.strokeRect(th*.34,th*.34,w-th*.68,h-th*.68);
      for(let i=0;i<42;i++){
        const side=i%4,t=((i*137)%1000)/1000,offset=th+14+(i%3)*15;
        const x=side===0||side===2?w*t:side===1?w-offset:offset,y=side===0?offset:side===2?h-offset:h*t;
        c.save();c.translate(x,y);c.rotate(i*1.7);c.fillStyle=i%2?a:b;
        if(i%3===0){c.beginPath();c.arc(0,0,6+i%4,0,Math.PI*2);c.fill();}else c.fillRect(-6,-18,12,36);c.restore();
      }
    }else{
      c.strokeStyle=a;c.lineWidth=Math.max(3,th*.35);c.strokeRect(th*.5,th*.5,w-th,h-th);
      for(const [x,y,sx,sy] of [[th,th,1,1],[w-th,th,-1,1],[th,h-th,1,-1],[w-th,h-th,-1,-1]]){
        c.save();c.translate(x,y);c.scale(sx,sy);c.strokeStyle=a;c.lineWidth=5;c.beginPath();c.moveTo(0,160);c.quadraticCurveTo(10,10,160,0);c.stroke();
        for(let i=0;i<6;i++){c.save();c.translate(16+i*21,120-i*20);c.rotate(-.8+i*.18);c.fillStyle=i%2?a:b;c.beginPath();c.ellipse(17,0,26,10,0,0,Math.PI*2);c.fill();c.restore();}c.restore();
      }
    }
    const title=String(options.title||'').trim().slice(0,60),subtitle=String(options.subtitle||'').trim().slice(0,70);
    if(title||subtitle||logo){
      const bandH=126,bandY=options.position==='top'?th+12:h-th-bandH-12;
      c.fillStyle='rgba(12,9,17,.86)';c.fillRect(th+16,bandY,w-2*(th+16),bandH);
      c.strokeStyle=a;c.lineWidth=3;c.strokeRect(th+16,bandY,w-2*(th+16),bandH);
      if(logo)contain(c,logo,th+33,bandY+15,180,bandH-30);
      const left=logo?th+235:th+38,right=w-th-38,center=(left+right)/2;
      if(title)text(c,title,center,bandY+bandH*(subtitle ? .34 : .5),right-left,48,b,'700');
      if(subtitle)text(c,subtitle,center,bandY+bandH*(title ? .76 : .5),right-left,30,a,'500');
    }
    return canvas;
  }
  function stripFromSources(sources,{title='DJ ICE',subtitle='',logo=null,overlay=null}={}){
    const canvas=create(600,1800),c=canvas.getContext('2d',{alpha:false}),w=600,h=1800;
    c.fillStyle='#fffaf1';c.fillRect(0,0,w,h);c.strokeStyle='#c8a562';c.lineWidth=5;c.strokeRect(12,12,w-24,h-24);
    const header=logo?240:196,footer=128,gap=20;
    if(logo)contain(c,logo,180,26,240,92);
    text(c,title||'DJ ICE',w/2,logo?148:81,w-58,42,'#17101c','700');
    text(c,subtitle||'PHOTOBOOTH',w/2,logo?191:132,w-60,26,'#99743b');
    const items=sources.length===1?[sources[0],sources[0],sources[0]]:sources.slice(0,4);
    if(!items.length)throw Error('Aucune photo.');
    const cell=(h-header-footer-(items.length-1)*gap)/items.length;
    items.forEach((source,i)=>{
      const x=32,y=header+i*(cell+gap);
      const box=contain(c,source,x+5,y+5,w-74,cell-10);
      if(overlay)c.drawImage(overlay,...box);
      c.strokeStyle='#c8a562';c.lineWidth=3;c.strokeRect(box[0]-2,box[1]-2,box[2]+4,box[3]+4);
    });
    text(c,'DJ ICE',w/2,h-72,w-80,35,'#17101c','700');text(c,'Le souvenir de votre soirée',w/2,h-38,w-80,20,'#99743b','500');return canvas;
  }
  async function printPage(p,key,quality="high"){
    key=formatKey(key);
    const plan=FORMATS[key],canvas=create(...plan.px),c=canvas.getContext('2d',{alpha:false});
    if(key==='strip'||key==='strips'){
      let strip;
      if(typeof p.strip==='string'&&p.strip.length<=650000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.strip)){
        try{strip=await imageFrom(p.strip);}catch{}
      }
      if(!strip){const img=await imageFrom(p.image);strip=stripFromSources([img],{title:p.eventName||'DJ ICE'});}
      c.drawImage(strip,0,0,600,1800);
      if(key==='strips'){c.drawImage(strip,600,0,600,1800);c.strokeStyle='#aaa';c.lineWidth=1;c.setLineDash([12,10]);c.beginPath();c.moveTo(600,0);c.lineTo(600,1800);c.stroke();}
    }else{const img=await imageFrom(p.image);cover(c,img,0,0,canvas.width,canvas.height);}
    if(quality==="standard"){const reduced=create(Math.round(canvas.width*2/3),Math.round(canvas.height*2/3));reduced.getContext("2d",{alpha:false}).drawImage(canvas,0,0,reduced.width,reduced.height);return {image:reduced.toDataURL("image/jpeg",.88),mm:plan.mm,px:[reduced.width,reduced.height]};}
    return {image:canvas.toDataURL('image/jpeg',.94),mm:plan.mm,px:plan.px};
  }
  function testImage(){
    const c=create(1600,900),ctx=c.getContext('2d');ctx.fillStyle='#d9bb8a';ctx.fillRect(0,0,1600,900);ctx.fillStyle='#f5e8dc';ctx.fillRect(180,80,1240,740);ctx.strokeStyle='#222';ctx.lineWidth=6;ctx.strokeRect(180,80,1240,740);
    text(ctx,'DJ ICE · TEST D’IMPRESSION',800,160,1450,64,'#111','700');text(ctx,'Vérifiez que la couleur atteint les bords du papier.',800,270,1400,36,'#333');
    ['#111111','#e23985','#d6ae63','#27a8b8','#74bf68','#f5e8dc'].forEach((a,i)=>{ctx.fillStyle=a;ctx.fillRect(90+i*240,380,220,220);});text(ctx,'Aucune photo client utilisée',800,760,1400,34,'#333');
    return c.toDataURL('image/jpeg',.92);
  }
  window.BoothStudio={FORMATS,formatKey,frame,stripFromSources,printPage,testImage,imageFrom};
})();

