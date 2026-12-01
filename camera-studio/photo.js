"use strict";

const Photo = (() => {
  function canvas(w,h){
    const node=document.createElement("canvas");node.width=w;node.height=h;return node;
  }
  function downsample(source,width,height,limit=1300){
    const scale=Math.min(1,limit/Math.max(width,height));
    const dest=canvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
    dest.getContext("2d").drawImage(source,0,0,dest.width,dest.height);
    return dest;
  }
  async function fromFile(file){
    if(!file||!/[.](jpe?g|png)$/i.test(file.name))throw new Error("JPG 또는 PNG 사진을 선택해 주세요.");
    if(file.size>35*1024*1024)throw new Error("35 MB 이하 사진을 선택해 주세요.");
    const url=URL.createObjectURL(file);
    try{
      const image=new Image();image.src=url;await image.decode();
      return downsample(image,image.naturalWidth,image.naturalHeight);
    }finally{URL.revokeObjectURL(url);}
  }
  function rotate(source){
    const dest=canvas(source.height,source.width),g=dest.getContext("2d");
    g.translate(dest.width,0);g.rotate(Math.PI/2);g.drawImage(source,0,0);return dest;
  }
  function bounds(source,margins){
    const {left,top,right,bottom}=margins;
    const x=Math.min(source.width-1,Math.round(source.width*left/100));
    const y=Math.min(source.height-1,Math.round(source.height*top/100));
    return {x,y,w:Math.min(source.width-x,Math.max(1,Math.round(source.width*(100-left-right)/100))),
      h:Math.min(source.height-y,Math.max(1,Math.round(source.height*(100-top-bottom)/100)))};
  }
  function cleaned(source,margins,sensitivity,smoothing,prepared){
    const {x,y,w,h}=bounds(source,margins);
    const scale=Math.min(1,900/Math.max(w,h));
    const dest=canvas(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
    const g=dest.getContext("2d",{willReadFrequently:true});
    g.drawImage(source,x,y,w,h,0,0,dest.width,dest.height);
    const image=g.getImageData(0,0,dest.width,dest.height);
    const data=image.data;
    const cutoff=247-sensitivity*1.09;
    for(let i=0;i<data.length;i+=4){
      if(prepared||!data[i+3])continue;
      const min=Math.min(data[i],data[i+1],data[i+2]);
      const max=Math.max(data[i],data[i+1],data[i+2]);
      const whiteness=min+(max-min)*.12;
      const keep=Math.max(0,Math.min(1,(cutoff+24-whiteness)/30));
      data[i+3]=Math.round(data[i+3]*keep);
      if(keep>0&&keep<1){
        for(let j=0;j<3;j++)data[i+j]=Math.max(0,(data[i+j]-255*(1-keep))/keep);
      }
    }
    g.putImageData(image,0,0);
    if(smoothing){
      const softened=canvas(dest.width,dest.height),sg=softened.getContext("2d");
      sg.filter="blur("+smoothing/3+"px)";sg.drawImage(dest,0,0);
      g.clearRect(0,0,dest.width,dest.height);g.drawImage(softened,0,0);
    }
    return trim(dest);
  }
  function trim(source){
    const {width:w,height:h}=source;
    const rgba=source.getContext("2d").getImageData(0,0,w,h).data;
    let xmin=w,xmax=-1,ymin=h,ymax=-1;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      if(rgba[(y*w+x)*4+3]<13)continue;
      xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
    }
    if(xmax<0)return null;
    const x=Math.max(0,xmin-3),y=Math.max(0,ymin-3);
    const width=Math.min(w,xmax+4)-x,height=Math.min(h,ymax+4)-y;
    const dest=canvas(width,height);
    dest.getContext("2d").drawImage(source,x,y,width,height,0,0,width,height);
    return dest;
  }
  function tint(source,color){
    if(!color)return source;
    const dest=canvas(source.width,source.height),g=dest.getContext("2d");
    g.drawImage(source,0,0);g.globalCompositeOperation="source-in";g.fillStyle=color;
    g.fillRect(0,0,dest.width,dest.height);return dest;
  }
  function stampPreview(source,settings){
    const w=420,h=360,dest=canvas(w,h),g=dest.getContext("2d");
    if(!source)return dest;
    const angle=(settings.random?settings.rotation+32:settings.rotation)*Math.PI/180;
    const ratio=Math.min(w,h)*.72/Math.hypot(source.width,source.height)*settings.scale/100;
    g.translate(w/2,h/2);g.rotate(angle);g.globalAlpha=settings.opacity/100;
    g.drawImage(source,-source.width*ratio/2,-source.height*ratio/2,source.width*ratio,source.height*ratio);
    return dest;
  }
  function exportStamp(source,settings){
    const a=settings.rotation*Math.PI/180,s=Math.min(settings.scale/100,1400/Math.max(source.width,source.height));
    const w=source.width*s,h=source.height*s;
    const dest=canvas(Math.max(1,Math.ceil(Math.abs(w*Math.cos(a))+Math.abs(h*Math.sin(a)))),
      Math.max(1,Math.ceil(Math.abs(w*Math.sin(a))+Math.abs(h*Math.cos(a)))));
    const g=dest.getContext("2d");
    g.translate(dest.width/2,dest.height/2);g.rotate(a);g.globalAlpha=settings.opacity/100;
    g.drawImage(source,-w/2,-h/2,w,h);
    return dest;
  }
  return {canvas,downsample,fromFile,rotate,bounds,cleaned,tint,stampPreview,exportStamp};
})();
