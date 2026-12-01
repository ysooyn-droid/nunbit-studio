import {CameraInput} from "./camera-input.js";
import {clamp,direction,estimate,fitGaze,fitHead,median,movement,poseDistance,summarize} from "./gaze-core.js";

const $ = id => document.getElementById(id);
const stage=$("stage"), drawing=$("drawing"), overlay=$("overlay"), video=$("video");
const ctx=drawing.getContext("2d"), mirror=overlay.getContext("2d");
const center=[.5,.5];
const corners=[[.17,.20],[.83,.20],[.83,.77],[.17,.77]];
const five=[center,...corners], nine=[...five,[.50,.20],[.83,.48],[.50,.77],[.17,.48]];
const checks=[[.32,.35],[.68,.35],[.52,.65]];
let cameraState="idle", calibration=null, run=null, compare=null;
let lastFrame=null, neutral=null, neutralFrames=[], motionHistory=[];
let previewWidth=0, previewHeight=0, drawCSSWidth=0, drawCSSHeight=0, density=1, hasInk=false;
let filter=null, previous=null, lastTime=0;

const setText=(id,text)=>{
  const el=$(id);
  if(el.textContent!==text)el.textContent=text;
};
function trouble(problem){
  $("problem").hidden=!problem;
  setText("problem-title",problem?.title||"");
  setText("problem-detail",problem?.detail||"");
}
function position(id,pos){
  const el=$(id);
  el.hidden=!pos;
  if(id==="target")stage.dataset.targetEdge=pos?.[1]>.65?"bottom":"";
  if(!pos)return;
  el.style.setProperty("--x",pos[0]*100+"%");
  el.style.setProperty("--y",pos[1]*100+"%");
}
function stageNote(title="",sub="",progress=null){
  $("stage-status").hidden=!title;
  setText("stage-message",title);setText("stage-sub",sub);
  $("capture-progress").hidden=progress===null;
  if(progress!==null)$("capture-progress").value=clamp(progress,0,1);
}
function resetDot(reason=""){
  filter=null;previous=null;lastTime=0;
  position("gaze-dot",null);
  setText("coordinates",reason||"좌표 —");
}
function clearInk(){
  ctx.clearRect(0,0,drawing.width,drawing.height);
  previous=null;hasInk=false;
  syncButtons();
}
function syncButtons(){
  const ready=cameraState==="ready";
  $("calibrate").disabled=!ready||Boolean(run&&!run.retry)||Boolean(compare);
  setText("calibrate",run?.retry?"이 점 다시 측정":"보정 시작");
  $("point-count").disabled=Boolean(run||compare);
  $("validate").disabled=!ready||!calibration||Boolean(run||compare);
  $("compensate").disabled=!ready||!calibration||Boolean(run||compare);
  setText("compensate",calibration?.compensation?"머리 보정 해제":"머리 움직임 보정");
  $("draw-enabled").disabled=!ready||!calibration||Boolean(run||compare);
  $("clear").disabled=!hasInk;
  $("cancel").disabled=!run&&!compare;
  const comparisonDisabled=!ready||!lastFrame?.valid||Boolean(run||compare);
  $("eyes-test").disabled=comparisonDisabled;
  $("head-test").disabled=comparisonDisabled;
  $("empty-state").hidden=Boolean(run||compare||calibration);
  const emptyTitle=$("empty-state").querySelector("strong");
  const emptySub=$("empty-state").querySelector("p");
  const title=ready?"얼굴을 카메라에 맞추고 보정을 시작하세요.":"카메라를 켜고 시선을 보정하세요.";
  const sub=ready?"양쪽 눈에 ‘인식’이 표시되는지 확인하세요.":"보정 후 빨간 점이 추정 시선 위치에 표시됩니다.";
  if(emptyTitle.textContent!==title)emptyTitle.textContent=title;
  if(emptySub.textContent!==sub)emptySub.textContent=sub;
}
function viewGeometry(){
  const r=stage.getBoundingClientRect();
  const v=window.visualViewport;
  return [r.left-(v?.offsetLeft||0),r.top-(v?.offsetTop||0),r.width,r.height,v?.scale||1];
}
function geometryChanged(a,b){
  return a.some((v,i)=>Math.abs(v-b[i])>(i===4?.02:7));
}
function geometryGuard(){
  const now=viewGeometry();
  if(run&&geometryChanged(run.geometry,now)){
    const clearing=calibration&&geometryChanged(calibration.geometry,now);
    if(clearing)invalidate("화면 위치가 바뀌었어요. 다시 보정해 주세요.");
    else cancelRun("화면 위치가 바뀌어 현재 측정을 취소했어요.");
  }else if(calibration&&geometryChanged(calibration.geometry,now)){
    invalidate("화면 위치가 바뀌었어요. 다시 보정해 주세요.");
  }
}
function invalidate(reason){
  calibration=null;run=null;compare=null;position("target",null);resetDot();
  setText("cal-state","다시 보정 필요");
  setText("fit-report",reason);
  stageNote();syncButtons();
}
function resizeDrawing(){
  const width=stage.clientWidth,height=stage.clientHeight;
  if(!width||!height)return;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  const pxWidth=Math.max(1,Math.round(width*dpr)),pxHeight=Math.max(1,Math.round(height*dpr));
  if(drawing.width!==pxWidth||drawing.height!==pxHeight){
    let prior;
    if(hasInk){
      prior=document.createElement("canvas");prior.width=drawing.width;prior.height=drawing.height;
      prior.getContext("2d").drawImage(drawing,0,0);
    }
    drawing.width=pxWidth;drawing.height=pxHeight;
    if(prior)ctx.drawImage(prior,0,0,pxWidth,pxHeight);
    previous=null;
  }
  drawCSSWidth=width;drawCSSHeight=height;density=dpr;
  geometryGuard();
}
function drawPoint(point,time){
  if(!drawCSSWidth||!drawCSSHeight)return;
  const rawJump=filter?Math.hypot(point[0]-filter[0],point[1]-filter[1]):0;
  const newSegment=!filter||time-lastTime>420||rawJump>.30;
  const smoothing=Number($("smooth").value)/100;
  const alpha=1-smoothing**(Math.max(16,time-lastTime)/110);
  filter=newSegment?point:filter.map((n,i)=>n+(point[i]-n)*alpha);
  lastTime=time;
  position("gaze-dot",filter);
  const actual=stage.getBoundingClientRect();
  const cssX=filter[0]*actual.width+actual.left,cssY=filter[1]*actual.height+actual.top;
  setText("coordinates","화면 "+Math.round(cssX)+", "+Math.round(cssY)+" px");
  if(!$("draw-enabled").checked){previous=null;return;}
  const path=filter.map((n,i)=>n*(i?drawing.height:drawing.width));
  if(!newSegment&&previous&&Math.hypot(path[0]-previous[0],path[1]-previous[1])>.55*density){
    ctx.beginPath();ctx.strokeStyle="#1b655b";ctx.lineWidth=3*density;ctx.lineCap="round";ctx.lineJoin="round";
    ctx.moveTo(...previous);ctx.lineTo(...path);ctx.stroke();
    if(!hasInk){hasInk=true;syncButtons();}
  }
  previous=path;
}
function previewBox(){
  const rect=overlay.getBoundingClientRect();
  const w=rect.width,h=rect.height;
  const dp=Math.min(2,window.devicePixelRatio||1);
  if(overlay.width!==Math.round(w*dp)||overlay.height!==Math.round(h*dp)){
    overlay.width=Math.round(w*dp);overlay.height=Math.round(h*dp);
  }
  mirror.setTransform(dp,0,0,dp,0,0);
  mirror.clearRect(0,0,w,h);
  const ratio=Math.min(w/Math.max(1,previewWidth),h/Math.max(1,previewHeight));
  const width=previewWidth*ratio,height=previewHeight*ratio;
  return ([x,y])=>[(w-width)/2+(1-x)*width,(h-height)/2+y*height];
}
function eyeOverlay(frame){
  const locate=previewBox();
  if(!frame?.face||!$("overlay-enabled").checked)return;
  const path=(points,color,closed=true)=>{
    if(!points?.length)return;
    mirror.beginPath();
    points.forEach((point,i)=>i?mirror.lineTo(...locate(point)):mirror.moveTo(...locate(point)));
    if(closed)mirror.closePath();
    mirror.lineJoin="round";mirror.strokeStyle=color;mirror.lineWidth=1.4;mirror.stroke();
  };
  const marker=(p,r,color)=>{
    if(!p)return;
    mirror.beginPath();mirror.arc(...locate(p),r,0,Math.PI*2);
    mirror.fillStyle=color;mirror.fill();mirror.lineWidth=1;mirror.strokeStyle="#14271e";mirror.stroke();
  };
  path(frame.facePath,"#aee2cd");
  marker(frame.nose,2.6,"#e1f8ec");
  for(const eye of Object.values(frame.eyes)){
    path(eye.outline,eye.valid?"#e1fbef":"#f8bd79");
    if(eye.valid&&eye.irisOK){
      path(eye.ring,"#58f2bb");
      marker(eye.iris,2.4,"#58f2bb");
    }
    marker(eye.pupil,2.1,"#ffba4a");
  }
}
function signal(id,status,state){
  const item=$("signal-"+id);
  setText(item.id,status);
  item.dataset.state=state;
}
function signals(frame){
  const active=cameraState==="ready";
  signal("face",frame.face?"인식":active?"미인식":"—",frame.face?"good":active?"warn":"idle");
  for(const side of ["left","right"]){
    const eye=frame.eyes?.[side];
    const status=eye?.valid?"인식":eye&&!eye.open&&eye.outline?"감김":active?"미인식":"—";
    signal(side,status,eye?.valid?"good":active?"warn":"idle");
  }
  const eyes=Object.values(frame.eyes||{});
  setText("signal-iris",eyes.length?eyes.filter(e=>e.valid&&e.irisOK).length+" / 2":"—");
  setText("signal-pupil",eyes.length?eyes.filter(e=>e.pupil).length+" / 2":"—");
  setText("signal-direction",direction(frame.eye,calibration?.centerEye||neutral));
}
function updateMotion(frame,now){
  const recent=motionHistory.find(entry=>now-entry.time>=430);
  const change=movement(recent?.frame,frame);
  motionHistory=motionHistory.filter(entry=>now-entry.time<720);
  if(frame.pose)motionHistory.push({time:now,frame:{pose:frame.pose,eye:frame.eye}});
  $("head-meter").value=clamp(change?.head||0,0,1);
  $("eye-meter").value=clamp(change?.eye||0,0,1);
  setText("motion-label",change?.kind||"대기");
  const deg=r=>Math.round(r*180/Math.PI)+"°";
  setText("head-pose",frame.pose?"추정 회전　좌우 "+deg(frame.pose[2])+" · 상하 "+deg(frame.pose[3])+" · 기울기 "+deg(frame.pose[4]):"회전 —");
}
function resetStateForStop(){
  calibration=null;run=null;compare=null;lastFrame=null;neutral=null;neutralFrames=[];motionHistory=[];
  position("target",null);resetDot();stageNote();signals({face:false});eyeOverlay(null);updateMotion({pose:null},performance.now());
  setText("cal-state","보정 전");
  setText("fit-report","검증점은 보정에 사용하지 않은 위치입니다.");
  setText("performance-info","—");setText("stream-info","미리보기");
  setText("motion-instructions","눈의 변화와 머리 자세의 변화를 따로 표시합니다.");
}
function cameraChanged(state,info){
  cameraState=state;
  const descriptions={
    idle:["카메라 꺼짐","idle","카메라 시작"],
    opening:["권한 및 카메라 확인","warn","카메라 취소"],
    loading:[info.fallback?"모델 다시 준비 중":"모델 준비 중","warn","카메라 종료"],
    ready:["카메라 켜짐","good","카메라 종료"],
    preview:["미리보기만 사용 중","warn","카메라 종료"]
  };
  const [description,theme,button]=descriptions[state];
  setText("camera-state",description);$("camera-state").dataset.state=theme;
  setText("camera-toggle",button);
  $("video-placeholder").hidden=Boolean(info.preview);
  if(state==="idle")resetStateForStop();
  if(info.preview){
    previewWidth=video.videoWidth;previewHeight=video.videoHeight;
    const mode=state==="ready"?(info.mode==="worker"?"백그라운드":"호환 모드"):"";
    setText("stream-info",previewWidth+" × "+previewHeight+(mode?" · "+mode:""));
  }
  syncButtons();
}

function readyGeometry(){
  stage.scrollIntoView({block:"nearest",behavior:"instant"});
  return viewGeometry();
}
function startRun(kind){
  if(cameraState!=="ready" || (kind!=="calibration"&&!calibration))return;
  if(run)return;
  const geometry=readyGeometry();
  if(kind!=="calibration"&&geometryChanged(calibration.geometry,geometry)){
    invalidate("캔버스 위치가 달라졌어요. 다시 보정해 주세요.");return;
  }
  const points=kind==="calibration"?($("point-count").value==="9"?nine:five):(kind==="check"?checks:[center]);
  run={kind,points,geometry,index:0,samples:[],results:[],started:performance.now(),retry:false};
  compare=null;resetDot();syncButtons();
  calibrationTarget();
}
function calibrationTarget(){
  if(!run)return;
  run.started=performance.now();run.samples=[];run.retry=false;
  position("target",run.points[run.index]);
  if(run.kind==="head")stageNote("중앙점을 바라보세요","잠시 뒤 머리를 천천히 좌우·상하로 움직여 주세요.",0);
  else{
    const label=run.kind==="check"?"검증점":"보정점";
    stageNote(label+" "+(run.index+1)+" / "+run.points.length,"머리를 편하게 유지하고 점을 바라봐 주세요.",0);
  }
  syncButtons();
}
function cancelRun(message){
  run=null;compare=null;position("target",null);stageNote();resetDot();
  if(message)setText("fit-report",message);
  syncButtons();
}
function finishRun(){
  const completed=run;
  run=null;position("target",null);stageNote();resetDot();
  try{
    if(completed.kind==="calibration"){
      calibration={...fitGaze(completed.results),geometry:completed.geometry};
      setText("cal-state",completed.points.length+"점 보정 완료");
      setText("fit-report","보정점 교차 점검 "+Math.round(calibration.check*100)+"% · 검증점으로 확인해 보세요.");
    }else if(completed.kind==="head"){
      calibration.compensation=fitHead(completed.samples,calibration.reference);
      setText("fit-report","머리 움직임 보정을 적용했어요. 검증점으로 차이를 확인해 보세요.");
    }else{
      const r=stage.getBoundingClientRect();
      const pixelErrors=completed.results.map(s=>{
        const predicted=estimate(calibration,{...s,valid:true});
        if(!predicted.pos)return Math.hypot(r.width,r.height);
        return Math.hypot((predicted.pos[0]-s.target[0])*r.width,(predicted.pos[1]-s.target[1])*r.height);
      });
      setText("fit-report","검증점 3개 · 중앙 오차 "+Math.round(median(pixelErrors))+" px · 최대 "+Math.round(Math.max(...pixelErrors))+" px");
    }
  }catch(error){
    if(!calibration)setText("cal-state","보정 다시 시도");
    setText("fit-report",error.message);
    stageNote("측정값을 적용하지 못했어요",error.message);
  }
  syncButtons();
}
function sampleRun(frame,now){
  if(!run||run.retry)return;
  const age=now-run.started;
  if(run.kind==="head"){
    if(age>=950&&frame.valid&&poseDistance(frame.pose,calibration.reference)<1.5){
      run.samples.push({eye:frame.eye,pose:frame.pose});
    }
    stageNote("중앙점을 계속 바라봐 주세요","머리를 편한 범위에서 천천히 좌우·상하로 움직여 보세요.",(age-950)/5200);
    if(age>=6150)finishRun();
    return;
  }
  if(age>8500){
    run.retry=true;run.samples=[];
    stageNote("표본이 충분하지 않아요","양쪽 눈의 인식을 확인한 뒤 ‘이 점 다시 측정’을 눌러 주세요.");
    syncButtons();return;
  }
  if(age<700)return;
  run.samples=run.samples.filter(s=>now-s.time<1700);
  if(frame.valid) run.samples.push({eye:frame.eye,pose:frame.pose,time:now});
  const goodSpan=run.samples.length ? run.samples.at(-1).time-run.samples[0].time : 0;
  const label=run.kind==="check"?"검증점":"보정점";
  stageNote(label+" "+(run.index+1)+" / "+run.points.length,
    frame.valid?"시선을 유지해 주세요. 표본을 모으고 있어요.":"얼굴과 양쪽 눈이 보이도록 해 주세요.",
    Math.min(run.samples.length/6,goodSpan/900));
  if(!frame.valid||run.samples.length<6||goodSpan<850)return;
  const sample=summarize(run.samples);
  if(!sample)return;
  run.results.push({...sample,target:run.points[run.index]});
  run.index++;
  if(run.index===run.points.length)finishRun();
  else calibrationTarget();
}
function startComparison(kind){
  if(!lastFrame?.valid||run||compare)return;
  const baseline={pose:lastFrame.pose,eye:lastFrame.eye};
  readyGeometry();geometryGuard();
  compare={kind,baseline,started:performance.now(),head:0,eye:0,n:0};
  resetDot();syncButtons();
  const instructions=kind==="eyes"?"머리는 그대로 두고, 좌우로 이동하는 점을 눈으로 따라가세요.":"중앙점을 보면서 머리만 편한 범위에서 천천히 돌려 보세요.";
  setText("motion-instructions",instructions);
  position("target",kind==="eyes"?[.28,.48]:center);
  stageNote("움직임 비교 중",instructions,0);
}
function sampleComparison(frame,now){
  const {kind,started}=compare;
  const age=now-started;
  if(kind==="eyes")position("target",[Math.floor(age/1400)%2?.72:.28,.48]);
  const score=movement(compare.baseline,frame);
  if(score&&frame.valid){
    compare.head=Math.max(compare.head,score.head);
    compare.eye=Math.max(compare.eye,score.eye||0);
    compare.n++;
  }
  stageNote("움직임 비교 중","머리와 눈 신호를 각각 비교하고 있어요.",age/5400);
  if(age<5400)return;
  const summary=compare.n<6?"양쪽 눈 표본이 적었습니다. 조명과 얼굴 위치를 확인해 다시 시도해 주세요.":
    "최대 변화량(상대 단위) · 머리 "+compare.head.toFixed(2)+" / 눈 "+compare.eye.toFixed(2);
  setText("motion-instructions",summary);
  compare=null;position("target",null);stageNote();syncButtons();
}
function stale(reason){
  lastFrame={face:false};
  resetDot();signals(lastFrame);eyeOverlay(null);updateMotion({pose:null},performance.now());syncButtons();
  if(calibration||run||compare)stageNote("입력 대기",reason);
}
function onFrame(frame,stats){
  geometryGuard();
  lastFrame=frame;
  if(!neutral&&frame.valid){
    neutralFrames.push(frame.eye);
    if(neutralFrames.length>=5)neutral=[0,1].map(i=>median(neutralFrames.map(v=>v[i])));
  }
  if(video.videoWidth!==previewWidth||video.videoHeight!==previewHeight){
    if(calibration||run)invalidate("카메라 영상 크기가 달라졌어요. 다시 보정해 주세요.");
    previewWidth=video.videoWidth;previewHeight=video.videoHeight;
    setText("stream-info",previewWidth+" × "+previewHeight+" · "+(stats.mode==="worker"?"백그라운드":"호환 모드"));
  }
  setText("performance-info",stats.width+"×"+stats.height+" · "+stats.fps.toFixed(1)+" fps · "+Math.round(stats.ms)+" ms");
  eyeOverlay(frame);signals(frame);updateMotion(frame,stats.ts);syncButtons();
  if(run){sampleRun(frame,stats.ts);return;}
  if(compare){sampleComparison(frame,stats.ts);return;}
  if(!calibration)return;
  const result=estimate(calibration,frame);
  if(!result.pos){
    resetDot(result.reason);
    stageNote("그리기 일시중단",result.reason);
    return;
  }
  stageNote();drawPoint(result.pos,stats.ts);
}

const input=new CameraInput(video,{state:cameraChanged,error:trouble,stale,frame:onFrame});
$("camera-toggle").addEventListener("click",()=>{
  trouble(null);
  if(input.state==="idle")input.start();
  else input.stop();
});
$("calibrate").addEventListener("click",()=>run?.retry?calibrationTarget():startRun("calibration"));
$("validate").addEventListener("click",()=>startRun("check"));
$("compensate").addEventListener("click",()=>{
  if(calibration?.compensation){
    calibration.compensation=null;
    resetDot();setText("fit-report","머리 움직임 보정을 해제했어요.");syncButtons();
  }else startRun("head");
});
$("cancel").addEventListener("click",()=>cancelRun("현재 측정을 취소했어요."));
$("eyes-test").addEventListener("click",()=>startComparison("eyes"));
$("head-test").addEventListener("click",()=>startComparison("head"));
$("clear").addEventListener("click",clearInk);
$("draw-enabled").addEventListener("input",()=>{previous=null;});
$("overlay-enabled").addEventListener("input",()=>eyeOverlay(lastFrame));
$("smooth").addEventListener("input",()=>setText("smooth-value",$("smooth").value+"%"));
$("preset").addEventListener("change",()=>{
  input.setPreset($("preset").value);
  if(calibration||run||compare)invalidate("처리 해상도가 바뀌었어요. 다시 보정해 주세요.");
});
new ResizeObserver(resizeDrawing).observe(stage);
new ResizeObserver(()=>eyeOverlay(lastFrame)).observe(overlay);
window.addEventListener("scroll",geometryGuard,{passive:true});
window.addEventListener("resize",geometryGuard);
window.visualViewport?.addEventListener("resize",geometryGuard);
window.visualViewport?.addEventListener("scroll",geometryGuard,{passive:true});
document.addEventListener("visibilitychange",()=>{
  if(document.hidden&&input.state!=="idle"){
    input.stop();
    setText("fit-report","탭이 숨겨져 카메라를 종료했어요. 돌아오면 다시 시작해 주세요.");
  }
});
window.addEventListener("pagehide",()=>{if(input.state!=="idle")input.stop();});
syncButtons();
