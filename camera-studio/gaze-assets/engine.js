import { analyze } from "./gaze-core.js";

const local = path => new URL(path,import.meta.url).href;

export async function createEngine({ offscreen=false }={}){
  const { FilesetResolver, FaceLandmarker }=await import("./vendor/vision_bundle.js");
  const files=await FilesetResolver.forVisionTasks(local("./vendor/wasm"));
  const createCanvas=()=>offscreen ? new OffscreenCanvas(1,1) : document.createElement("canvas");
  const landmarker=await FaceLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:local("./vendor/face_landmarker.task"),delegate:"CPU"},
    canvas:createCanvas(),
    runningMode:"VIDEO",
    numFaces:1,
    minFaceDetectionConfidence:.55,
    minFacePresenceConfidence:.50,
    minTrackingConfidence:.50,
    outputFacialTransformationMatrixes:true
  });
  const sample=createCanvas();
  const context=sample.getContext("2d",{willReadFrequently:true});
  return {
    detect(source,stamp,width,height){
      const result=landmarker.detectForVideo(source,stamp);
      if(!result.faceLandmarks?.length)return {face:false};
      let read;
      if(context){
        if(sample.width!==width||sample.height!==height){sample.width=width;sample.height=height;}
        try{
          context.drawImage(source,0,0,width,height);
          read=(x,y,w,h)=>context.getImageData(x,y,w,h).data;
        }catch{ /* The landmark path still works without pixel readback. */ }
      }
      return analyze(result,width,height,read);
    },
    close(){landmarker.close();}
  };
}
