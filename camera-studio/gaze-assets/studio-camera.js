import { CameraInput } from "./camera-input.js";
import { estimate, fitGaze, summarize } from "./gaze-core.js";

const points = [[.5,.5],[.18,.22],[.82,.22],[.82,.77],[.18,.77]];
const byId = id => document.getElementById(id);
const rectChanged = (a,b) => ["left","top","width","height"].some(key=>Math.abs(a[key]-b[key])>8);

export class StudioCamera {
  constructor(session,onState,notify){
    this.session=session;
    this.surface=session.el.surface;
    this.onState=onState;
    this.notify=notify;
    this.setup=byId("camera-gaze-setup");
    this.status=byId("camera-gaze-status");
    this.preview=byId("camera-gaze-preview");
    this.action=byId("camera-gaze-action");
    this.dot=byId("camera-gaze-dot");
    this.target=byId("camera-gaze-target");
    this.loss=byId("camera-gaze-lost");
    this.input=new CameraInput(this.preview,{
      state:(state,info)=>this.change(state,info),
      error:error=>this.error(error),
      stale:()=>this.stale(),
      frame:(frame,stats)=>this.frame(frame,stats.ts)
    });
    byId("camera-gaze-cancel").onclick=()=>this.suspend();
  }
  show(message,label="",action){
    this.status.textContent=message;
    this.action.hidden=!label;
    this.action.textContent=label;
    this.action.disabled=!action;
    this.action.onclick=action||null;
  }
  prepare(){
    if(this.session.running||this.session.destroyed||this.session.cameraPreparing)return;
    this.session.cameraPreparing=true;
    this.onState(this.session);
    this.calibration=null;this.run=null;this.finished=false;
    this.lastFrame=null;this.bar(false);
    this.setup.hidden=false;
    if(this.input.state==="ready"){
      this.preview.hidden=false;
      this.awaitFace();
    }else{
      if(this.input.state!=="idle")this.input.stop();
      this.input.start();
    }
  }
  change(state,info){
    if(!this.session.cameraPreparing)return;
    this.preview.hidden=!info.preview;
    if(state==="opening")this.show("Chrome에서 카메라 권한 창이 뜨면 허용을 눌러 주세요.");
    if(state==="loading")this.show("카메라가 열렸어요. 시선 모델을 준비하고 있어요.");
    if(state==="ready")this.awaitFace();
  }
  error(error){
    if(this.session.cameraPreparing){
      this.run=null;this.finished=false;this.bar(false);
      this.show(error.title+" · "+error.detail,"카메라 다시 열기",()=>{
        this.input.stop();this.input.start();
      });
    }else if(this.session.running){
      this.lose();
      this.session.pause();
      this.notify(error.title+" · "+error.detail);
    }
  }
  awaitFace(){
    const ready=this.lastFrame?.valid;
    this.show(ready?"양쪽 눈이 보여요. 준비되면 5점 보정을 시작하세요.":"전면 카메라에 양쪽 눈이 보이도록 위치를 맞추세요.",
      "5점 보정 시작",ready?()=>this.startRun():null);
  }
  bar(measuring){
    this.setup.classList.toggle("measuring",measuring);
    this.target.hidden=!measuring;
    this.preview.hidden=measuring||this.input?.state!=="ready";
  }
  position(element,point){
    element.style.left=point[0]*100+"%";
    element.style.top=point[1]*100+"%";
    element.hidden=false;
  }
  startRun(){
    this.run={index:0,results:[],geo:this.surface.getBoundingClientRect(),started:performance.now(),samples:[]};
    this.finished=false;
    this.bar(true);
    this.nextPoint();
  }
  nextPoint(){
    this.run.started=performance.now();
    this.run.samples=[];
    this.position(this.target,points[this.run.index]);
    this.show("보정점 "+(this.run.index+1)+" / 5 · 점을 바라봐 주세요.");
  }
  sample(frame,now){
    const run=this.run;
    if(rectChanged(run.geo,this.surface.getBoundingClientRect())){
      this.retry("화면 크기가 바뀌었어요.");
      return;
    }
    const age=now-run.started;
    if(age>8500){this.retry("안정된 눈 표본이 부족했어요.");return;}
    if(age<700)return;
    run.samples=run.samples.filter(sample=>now-sample.t<1700);
    if(!frame.valid)return;
    run.samples.push({eye:frame.eye,pose:frame.pose,t:now});
    if(run.samples.length<6||now-run.samples[0].t<850)return;
    const result=summarize(run.samples);
    if(!result)return;
    run.results.push({...result,target:points[run.index]});
    run.index++;
    if(run.index<points.length){this.nextPoint();return;}
    try{
      this.calibration=fitGaze(run.results);
      this.geometry=run.geo;
    }catch(error){this.retry(error.message);return;}
    this.run=null;this.finished=true;this.bar(false);
    this.show("5점 보정을 마쳤어요. 그리기를 시작할 수 있어요.","그리기 시작",()=>{
      this.setup.hidden=true;
      this.preview.hidden=true;
      this.session.cameraPreparing=false;
      this.session.resume();
    });
  }
  retry(reason){
    this.run=null;
    this.finished=true;
    this.bar(false);
    this.show(reason+" 양쪽 눈이 보이는지 확인하고 다시 보정해 주세요.","다시 보정",()=>this.startRun());
  }
  stale(){
    this.lose();
    this.lastFrame=null;
    if(this.session.cameraPreparing&&this.input.state==="ready"){
      if(this.run)this.retry("최근 카메라 프레임이 들어오지 않았어요.");
      else if(!this.finished)this.awaitFace();
    }
  }
  frame(frame,now){
    this.lastFrame=frame;
    if(this.session.cameraPreparing){
      if(this.run)this.sample(frame,now);
      else if(!this.finished)this.awaitFace();
      return;
    }
    if(!this.session.running||!this.calibration)return;
    const rect=this.surface.getBoundingClientRect();
    if(rectChanged(this.geometry,rect)){
      this.lose(false);
      this.session.pause();
      this.prepare();
      return;
    }
    const result=estimate(this.calibration,frame);
    if(!result.pos){this.lose();return;}
    this.loss.hidden=true;
    this.position(this.dot,result.pos);
    this.session.cameraPoint(rect.left+result.pos[0]*rect.width,rect.top+result.pos[1]*rect.height);
  }
  lose(announce=true){
    this.dot.hidden=true;
    this.session.leave();
    this.loss.hidden=!(announce&&this.session.running);
  }
  canResume(){
    if(this.session.cameraPreparing)return false;
    if(this.calibration&&this.input.state==="ready")return true;
    this.prepare();
    return false;
  }
  suspend(){
    this.session.cameraPreparing=false;
    this.setup.hidden=true;
    this.run=null;this.calibration=null;this.finished=false;
    this.bar(false);this.input.stop();this.preview.hidden=true;this.lose(false);
    if(!this.session.destroyed)this.onState(this.session);
  }
  destroy(){this.suspend();}
}
