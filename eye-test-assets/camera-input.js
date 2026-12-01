const PRESETS={
  lite:{edge:384,fps:8},balanced:{edge:480,fps:12},detail:{edge:640,fps:18}
};
const byName={
  NotAllowedError:"Chrome 주소창의 사이트 설정과 Android 설정에서 Chrome의 카메라 권한을 허용한 뒤 다시 시도해 주세요.",
  NotFoundError:"브라우저가 사용할 수 있는 전면 카메라를 찾지 못했습니다. 기본 카메라 앱에서 전면 카메라를 확인해 주세요.",
  NotReadableError:"다른 앱이나 브라우저 탭이 카메라를 사용 중이거나 기기에서 카메라를 열 수 없습니다. 다른 앱을 닫고 다시 시도해 주세요.",
  AbortError:"카메라를 켜는 중 입력이 중단되었습니다. 다른 카메라 앱을 닫고 다시 시도해 주세요.",
  OverconstrainedError:"요청한 카메라 조건을 충족할 수 없습니다. 전면 렌즈 연결과 Chrome 업데이트를 확인해 주세요.",
  SecurityError:"브라우저 설정 또는 사이트 정책이 카메라 접근을 차단했습니다. 독립 HTTPS 페이지에서 권한을 다시 확인해 주세요.",
  InvalidStateError:"페이지가 활성 상태일 때 카메라를 켜 주세요.",
  InsecureContext:"GitHub Pages의 HTTPS 주소나 PC의 localhost에서 직접 열어 주세요.",
  NoMediaAPI:"Chrome의 일반 탭에서 HTTPS 주소를 열어 주세요. 앱 안의 미리보기나 파일 탐색기 미리보기에서는 카메라를 쓸 수 없을 수 있습니다.",
  CameraPolicy:"다른 사이트에 삽입된 창의 카메라 권한이 차단되었습니다. 주소를 Chrome 탭에서 직접 열어 주세요.",
  WrongFacing:"후면 카메라가 열렸습니다. 다른 카메라 앱을 종료한 뒤 전면 카메라 접근을 다시 시도해 주세요.",
  NoVideoFrames:"카메라 권한이 열렸지만 영상 프레임을 받지 못했습니다. 카메라를 끈 뒤 다시 시작해 주세요."
};
function named(name,message=""){
  const error=new Error(message);error.name=name;return error;
}
export function explainCamera(error){
  const code=error?.name||"UnknownError";
  const guidance=byName[code]||"카메라를 다시 시작하고, 계속되면 기본 카메라 앱과 Chrome 업데이트를 확인해 주세요.";
  const raw=error?.message?.trim();
  const constraint=error?.constraint ? " · 조건 "+error.constraint : "";
  return {title:"카메라를 열 수 없습니다",detail:guidance+" ("+code+constraint+(raw?" · "+raw.slice(0,180):"")+")"};
}
async function getCamera(){
  if(!window.isSecureContext)throw named("InsecureContext");
  if(!navigator.mediaDevices?.getUserMedia)throw named("NoMediaAPI");
  const policy=document.permissionsPolicy||document.featurePolicy;
  if(policy?.allowsFeature?.("camera")===false)throw named("CameraPolicy");
  const quality={width:{ideal:640},height:{ideal:480},frameRate:{ideal:24,max:30}};
  let stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:{...quality,facingMode:{exact:"user"}},audio:false});
  }catch(error){
    if(!["NotFoundError","OverconstrainedError"].includes(error.name))throw error;
    stream=await navigator.mediaDevices.getUserMedia({video:{...quality,facingMode:{ideal:"user"}},audio:false});
  }
  if(stream.getVideoTracks()[0]?.getSettings().facingMode==="environment"){
    for(const track of stream.getTracks())track.stop();
    throw named("WrongFacing");
  }
  return stream;
}

export class CameraInput {
  constructor(video,hooks){
    this.video=video;this.hooks=hooks;this.state="idle";
    this.generation=0;this.revision=0;this.setPreset("lite");this.lastVideoTime=-1;
    this.tick=this.tick.bind(this);
  }
  setPreset(id){
    this.preset=PRESETS[id]||PRESETS.lite;this.revision++;this.lastSample=-Infinity;
  }
  change(state,info={}){
    this.state=state;this.hooks.state(state,info);
  }
  async start(){
    if(this.state!=="idle")return;
    const token=++this.generation;
    this.change("opening");
    try{
      const stream=await getCamera();
      if(token!==this.generation){for(const track of stream.getTracks())track.stop();return;}
      this.stream=stream;
      this.video.srcObject=stream;
      for(const track of stream.getVideoTracks()){
        track.addEventListener("ended",()=>{
          if(token!==this.generation)return;
          this.stop();
          this.hooks.error({title:"카메라 연결이 끊겼습니다",detail:"카메라가 다른 앱으로 전환되었거나 브라우저에서 중단했습니다. 현재 페이지에서 다시 시작해 주세요. (TrackEnded)"});
        },{once:true});
      }
      await this.startPlayback(token);
      if(token!==this.generation)return;
    }catch(error){
      if(token!==this.generation)return;
      this.stop();
      this.hooks.error(explainCamera(error));
      return;
    }
    this.change("loading",{preview:true});
    await this.loadWorker(token);
  }
  async startPlayback(token){
    let timeout;
    try{
      const waiting=Promise.resolve(this.video.play()).then(()=>this.waitForVideo(token));
      await Promise.race([waiting,new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(named("NoVideoFrames")),8500);
      })]);
    }finally{clearTimeout(timeout);}
  }
  waitForVideo(token){
    return new Promise((resolve,reject)=>{
      const start=performance.now();
      const check=()=>{
        if(token!==this.generation||this.video.videoWidth>0){resolve();return;}
        if(performance.now()-start>7500)reject(named("NoVideoFrames"));
        else setTimeout(check,70);
      };
      check();
    });
  }
  async loadWorker(token){
    if(typeof Worker!=="function" || typeof createImageBitmap!=="function"){
      await this.loadMain(token,"이 브라우저가 백그라운드 추론에 필요한 기능을 지원하지 않습니다.");
      return;
    }
    try{
      const worker=new Worker(new URL("./eye-worker.js",import.meta.url),{name:"eye-preview-inference"});
      this.worker=worker;
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error("모델 응답 35초 초과")),35000);
        this.cancelWorkerInit=()=>{
          clearTimeout(timer);
          reject(new Error("카메라가 중단됨"));
        };
        worker.onmessage=({data})=>{
          switch(data.type){
            case "ready":clearTimeout(timer);resolve();break;
            case "init-error":clearTimeout(timer);reject(new Error(data.error));break;
            case "result":this.onResult(data,token);break;
            case "runtime-error":this.fallback(token,data.error);break;
          }
        };
        worker.onerror=event=>{
          event.preventDefault();
          if(this.mode==="worker")this.fallback(token,event.message);
          else{clearTimeout(timer);reject(new Error(event.message||"모델 실행 모듈을 불러오지 못했습니다."));}
        };
        worker.postMessage({type:"init"});
      });
      if(token!==this.generation)return;
      this.cancelWorkerInit=null;this.begin(token,"worker");
    }catch(error){
      if(token===this.generation)await this.fallback(token,error?.message);
    }
  }
  async fallback(token,detail){
    if(token!==this.generation||this.recovering)return;
    this.recovering=true;
    this.cancelWorkerInit?.();this.cancelWorkerInit=null;
    this.worker?.terminate();this.worker=null;this.pending=null;
    this.stopLoop();
    this.hooks.stale("모델 실행 방식을 변경하고 있습니다.");
    this.change("loading",{preview:true,fallback:true});
    await this.loadMain(token,detail);
    if(token===this.generation)this.recovering=false;
  }
  async loadMain(token,firstError){
    try{
      const {createEngine}=await import("./engine.js");
      const engine=await createEngine();
      if(token!==this.generation){engine.close();return;}
      this.engine=engine;
      this.input=document.createElement("canvas");
      this.inputContext=this.input.getContext("2d");
      if(!this.inputContext)throw new Error("2D 영상 입력 컨텍스트를 만들 수 없습니다.");
      this.begin(token,"main");
    }catch(error){
      if(token!==this.generation)return;
      this.failModel(firstError?[firstError,error?.message].filter(Boolean).join(" / "):error?.message);
    }
  }
  failModel(raw){
    this.stopLoop();
    this.engine?.close();this.engine=null;this.mode=null;this.pending=null;
    this.hooks.stale("시선 분석이 중단되었습니다.");
    this.change("preview",{preview:true});
    this.hooks.error({
      title:"카메라는 켜졌지만 시선 모델을 실행할 수 없습니다",
      detail:"배포 폴더에 모델과 WASM 파일이 모두 있는지 확인하고 Chrome을 업데이트한 뒤 다시 켜 주세요. (ModelError"+
        (raw?" · "+String(raw).slice(0,260):"")+")"
    });
  }
  begin(token,mode){
    if(token!==this.generation)return;
    this.mode=mode;this.pending=null;this.lastVideoTime=-1;this.lastSample=-Infinity;
    this.lastResult=performance.now();this.stale=false;this.resultTimes=[];
    this.change("ready",{preview:true,mode});
    this.raf=requestAnimationFrame(this.tick);
  }
  stopLoop(){
    cancelAnimationFrame(this.raf);
    this.raf=0;
  }
  tick(now){
    if(this.state!=="ready")return;
    this.raf=requestAnimationFrame(this.tick);
    if(now-this.lastResult>690&&!this.stale){
      this.stale=true;
      this.hooks.stale("최근 카메라 프레임이 없어 그리기를 멈췄어요.");
    }
    if(this.pending&&now-this.pending.stamp>7500&&this.mode==="worker"){
      this.fallback(this.generation,"프레임 분석 응답 7.5초 초과");return;
    }
    const fps=this.mode==="main"?Math.min(10,this.preset.fps):this.preset.fps;
    if(this.pending || this.video.readyState<2 || now-this.lastSample<1000/fps || this.video.currentTime===this.lastVideoTime)return;
    this.lastSample=now;this.lastVideoTime=this.video.currentTime;
    const {videoWidth:vw,videoHeight:vh}=this.video;
    const ratio=Math.min(1,this.preset.edge/Math.max(vw,vh));
    const width=Math.max(1,Math.round(vw*ratio)),height=Math.max(1,Math.round(vh*ratio));
    const token=this.generation;
    const request={stamp:now,revision:this.revision,width,height};
    this.pending=request;
    if(this.mode==="worker"){
      createImageBitmap(this.video,{resizeWidth:width,resizeHeight:height,resizeQuality:"medium"}).then(bitmap=>{
        if(token!==this.generation||this.pending!==request||!this.worker){bitmap.close();return;}
        this.worker.postMessage({type:"frame",bitmap,stamp:request.stamp},[bitmap]);
      }).catch(error=>this.fallback(token,error?.message));
      return;
    }
    const start=performance.now();
    try{
      if(this.input.width!==width||this.input.height!==height){this.input.width=width;this.input.height=height;}
      this.inputContext.drawImage(this.video,0,0,width,height);
      const frame=this.engine.detect(this.input,request.stamp,width,height);
      this.onResult({frame,stamp:request.stamp,ms:performance.now()-start},token);
    }catch(error){this.failModel(error?.message);}
  }
  onResult(data,token){
    const request=this.pending;
    if(token!==this.generation||!request||request.stamp!==data.stamp)return;
    this.pending=null;
    const now=performance.now();
    if(request.revision!==this.revision||now-request.stamp>690)return;
    this.lastResult=now;this.stale=false;
    this.resultTimes.push(now);
    this.resultTimes=this.resultTimes.filter(t=>now-t<1800);
    const fps=this.resultTimes.length>1 ? 1000*(this.resultTimes.length-1)/(now-this.resultTimes[0]) : 0;
    this.hooks.frame(data.frame,{ts:now,ms:data.ms,fps,width:request.width,height:request.height,mode:this.mode});
  }
  stop(){
    this.generation++;this.pending=null;this.recovering=false;this.mode=null;
    this.stopLoop();
    this.cancelWorkerInit?.();this.cancelWorkerInit=null;
    this.worker?.terminate();this.worker=null;
    this.engine?.close();this.engine=null;this.input=null;this.inputContext=null;
    for(const t of this.stream?.getTracks()||[])t.stop();
    this.stream=null;this.video.pause();this.video.srcObject=null;
    this.change("idle");
  }
}
