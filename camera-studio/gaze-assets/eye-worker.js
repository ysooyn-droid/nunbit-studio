"use strict";

let engine;
self.onmessage=async ({data})=>{
  if(data.type==="init"){
    try{
      if(typeof OffscreenCanvas!=="function")throw new Error("OffscreenCanvas를 지원하지 않습니다.");
      const {createEngine}=await import("./engine.js");
      engine=await createEngine({offscreen:true});
      self.postMessage({type:"ready"});
    }catch(error){self.postMessage({type:"init-error",error:String(error?.message||error)});}
    return;
  }
  if(data.type!=="frame")return;
  const {bitmap,stamp}=data;
  const started=performance.now();
  try{
    const frame=engine.detect(bitmap,stamp,bitmap.width,bitmap.height);
    self.postMessage({type:"result",frame,stamp,ms:performance.now()-started});
  }catch(error){
    self.postMessage({type:"runtime-error",error:String(error?.message||error)});
  }finally{bitmap.close();}
};
