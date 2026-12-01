"use strict";

const stampDefs=[
  ["sensitivity","배경 제거 민감도","range",0,100,1,"%"],
  ["smooth","이미지 평활화","range",0,36,1,""],
  ["tint","도장 색 바꾸기","checkbox"],["color","새 도장 색상","color"],
  ["scale","도장 크기 배율","range",25,250,1,"%"],["opacity","도장 불투명도","range",0,100,1,"%"],
  ["rotation","도장 회전","range",-180,180,1,"°"],["random","찍을 때 무작위 회전","checkbox"]
];
const stampDefaults={sensitivity:32,smooth:0,tint:false,color:"#a85877",scale:100,opacity:100,rotation:0,random:false};
const emptyCrop=()=>({left:0,top:0,right:0,bottom:0});
let stampCameraOriginal,stampSource,stampBase,stampTint,stampFields,cropFields,stampEdit,stampPrepared=false,stampFrame=0,photoToken=0;
let cameraStream,cameraToken=0,dragStart,stampSaving=false;
const before=$("stamp-before"),after=$("stamp-after");
function fitTarget(target,source){
  target.width=source.width;target.height=source.height;
  target.getContext("2d").drawImage(source,0,0);
}
function setCrop(values){
  for(const [key,n] of Object.entries(values))cropFields.controls[key].value=n;
}
function readCrop(){
  const values=cropFields.read();
  values.right=Math.min(values.right,99-values.left);
  values.bottom=Math.min(values.bottom,99-values.top);
  return values;
}
function drawBefore(crop){
  fitTarget(before,stampSource);
  const {x,y,w,h}=Photo.bounds(stampSource,crop);
  if(x||y||w<before.width||h<before.height){
    const g=before.getContext("2d");
    g.fillStyle="#281c48a3";g.beginPath();
    g.rect(0,0,before.width,before.height);g.rect(x,y,w,h);g.fill("evenodd");
    g.lineWidth=Math.max(1,before.width/240);g.strokeStyle="#eac7ff";g.strokeRect(x,y,w,h);
  }
}
function refreshStamp(){
  cancelAnimationFrame(stampFrame);stampFrame=0;
  if(!stampSource)return;
  const crop=readCrop(),s=stampFields.read();
  drawBefore(crop);
  stampFields.controls.color.disabled=!s.tint;
  stampBase=Photo.cleaned(stampSource,crop,s.sensitivity,s.smooth,stampPrepared);
  stampTint=stampBase?Photo.tint(stampBase,s.tint?s.color:null):null;
  fitTarget(after,Photo.stampPreview(stampTint,s));
  $("save-stamp").disabled=!stampTint||stampSaving;
  $("export-stamp").disabled=!stampTint;
}
function scheduleStamp(){
  cancelAnimationFrame(stampFrame);stampFrame=requestAnimationFrame(refreshStamp);
}
function setEditor(source,existing=null,cameraOriginal=existing?.cameraOriginal){
  stampCameraOriginal=cameraOriginal;
  stampSource=source;stampPrepared=Boolean(existing);stampEdit=existing;
  $("stamp-name").value=existing?.name||"";$("stamp-owner").value=existing?.owner||$("stamp-filter").value;
  $("save-stamp").textContent=existing?"변경 저장":"도장 등록";
  cropFields=fields([
    ["left","왼쪽","number",0,95],["top","위","number",0,95],
    ["right","오른쪽","number",0,95],["bottom","아래","number",0,95]
  ],emptyCrop(),scheduleStamp);
  $("crop-fields").replaceChildren(...cropFields.wrap.children);
  const defaults=existing?{...stampDefaults,scale:existing.scale,opacity:existing.opacity,
    rotation:existing.rotation,random:existing.random,tint:Boolean(existing.tint),color:existing.tint||stampDefaults.color}:stampDefaults;
  stampFields=fields(stampPrepared?stampDefs.slice(1):stampDefs,defaults,scheduleStamp);
  $("stamp-fields").replaceChildren(...stampFields.wrap.children);
  $("editor").hidden=false;refreshStamp();$("stamp-name").focus({preventScroll:true});
  $("editor").scrollIntoView({block:"nearest"});
}
function discardEditor(){
  photoToken++;
  cancelAnimationFrame(stampFrame);stampFrame=0;
  stampCameraOriginal=null;stampSource=null;stampBase=null;stampTint=null;stampEdit=null;
  dragStart=null;
  for(const c of [before,after]){c.width=1;c.height=1;}
  $("editor").hidden=true;$("photo").value="";
}
function closeCamera(){
  cameraToken++;
  for(const track of cameraStream?.getTracks()||[])track.stop();
  cameraStream=null;$("camera").srcObject=null;
  $("camera-box").hidden=true;$("take-photo").disabled=true;$("open-camera").disabled=false;
}
function leaveStampPage(){closeCamera();discardEditor();}
document.addEventListener("visibilitychange",()=>{if(document.hidden&&cameraStream)closeCamera();});
function pointInPhoto(event){
  const r=before.getBoundingClientRect();
  return {x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),
    y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};
}
function dragCrop(a,b){
  return {left:Math.min(95,Math.round(Math.min(a.x,b.x)*100)),right:Math.min(95,Math.round((1-Math.max(a.x,b.x))*100)),
    top:Math.min(95,Math.round(Math.min(a.y,b.y)*100)),bottom:Math.min(95,Math.round((1-Math.max(a.y,b.y))*100))};
}
before.addEventListener("pointerdown",e=>{
  if(!stampSource||e.button!==0)return;
  dragStart=pointInPhoto(e);before.setPointerCapture(e.pointerId);
});
before.addEventListener("pointermove",e=>{
  if(!dragStart)return;
  drawBefore(dragCrop(dragStart,pointInPhoto(e)));
});
function finishCrop(e){
  if(!dragStart)return;
  const p=pointInPhoto(e);
  if(e.type==="pointerup"&&Math.abs(p.x-dragStart.x)>.03&&Math.abs(p.y-dragStart.y)>.03){
    setCrop(dragCrop(dragStart,p));
  }
  dragStart=null;refreshStamp();
}
before.addEventListener("pointerup",finishCrop);
before.addEventListener("pointercancel",finishCrop);
$("photo").addEventListener("change",async e=>{
  const file=e.target.files[0];e.target.value="";
  if(!file)return;
  closeCamera();const token=++photoToken;
  try{
    const source=await Photo.fromFile(file);
    if(currentPage==="stamps"&&token===photoToken)setEditor(source);
  }catch(error){
    if(currentPage==="stamps"&&token===photoToken)notify(error.name==="EncodingError"?"사진을 열 수 없습니다. JPG 또는 PNG 파일을 확인해 주세요.":errorMessage(error));
  }
});
$("open-camera").onclick=async ()=>{
  if(!navigator.mediaDevices?.getUserMedia){notify("카메라 촬영은 HTTPS 또는 localhost의 Chrome·Edge에서 열어 주세요.");return;}
  const token=++cameraToken;
  $("open-camera").disabled=true;$("camera-box").hidden=false;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1280}},audio:false});
    if(token!==cameraToken||currentPage!=="stamps"){for(const track of stream.getTracks())track.stop();return;}
    cameraStream=stream;$("camera").srcObject=stream;await $("camera").play();
    if(token===cameraToken)$("take-photo").disabled=false;
  }catch(error){
    if(token!==cameraToken)return;
    closeCamera();
    notify(error.name==="NotAllowedError"||error.name==="SecurityError"?
      "카메라 권한을 허용한 뒤 다시 시도하세요. 기존 사진을 선택할 수도 있어요.":
      "카메라를 열 수 없어요. Windows에서 연결 상태를 확인하거나 사진을 선택하세요.");
  }
};
$("close-camera").onclick=closeCamera;
$("take-photo").onclick=()=>{
  const video=$("camera");
  if(!video.videoWidth)return;
  const source=Photo.downsample(video,video.videoWidth,video.videoHeight);
  photoToken++;closeCamera();setEditor(source,null,store.token?source.toDataURL("image/png"):null);
};
$("rotate-photo").onclick=()=>{
  if(!stampSource)return;
  stampSource=Photo.rotate(stampSource);setCrop(emptyCrop());refreshStamp();
};
$("reset-crop").onclick=()=>{setCrop(emptyCrop());refreshStamp();};
$("cancel-stamp").onclick=discardEditor;
$("export-stamp").onclick=async ()=>{
  try{
    refreshStamp();
    if(stampTint)download(await blobOf(Photo.exportStamp(stampTint,stampFields.read())),filename($("stamp-name").value,"눈빛공방 도장")+".png");
  }catch(error){notify(errorMessage(error));}
};
$("save-stamp").onclick=async ()=>{
  if(!stampSource||$("save-stamp").disabled)return;
  refreshStamp();
  if(!stampTint)return;
  const s=stampFields.read();
  const stamp={id:stampEdit?.id||LocalData.id(),revision:LocalData.id(),name:$("stamp-name").value.trim()||"나만의 도장",
    owner:$("stamp-owner").value.trim(),base:stampBase.toDataURL("image/png"),png:stampTint.toDataURL("image/png"),
    scale:s.scale,opacity:s.opacity,rotation:s.rotation,random:s.random,tint:s.tint?s.color:"",
    created:stampEdit?.created||new Date().toISOString(),
    ...(stampCameraOriginal?{cameraOriginal:stampCameraOriginal}:{})};
  const token=photoToken;
  stampSaving=true;$("save-stamp").disabled=true;
  try{
    await store.put("stamps",stamp);
    if(token===photoToken)discardEditor();
    updateFilters();renderStamps();
    notify("도장을 저장했어요. 지금 활동에 사용할 수 있어요.");
  }catch(error){notify(errorMessage(error));}
  finally{stampSaving=false;$("save-stamp").disabled=!stampTint;}
};
async function editStamp(s){
  closeCamera();const token=++photoToken;
  try{
    const img=new Image();img.src=s.base||s.png;await img.decode();
    if(currentPage==="stamps"&&token===photoToken)setEditor(Photo.downsample(img,img.width,img.height),s);
  }catch(error){notify(errorMessage(error));}
}
function renderStamps(){
  const owner=$("stamp-filter").value;
  const filtered=store.data.stamps.filter(s=>!owner||!s.owner||s.owner===owner).sort((a,b)=>(b.created||"").localeCompare(a.created||""));
  clearAndAppend($("stamp-list"),filtered.map(s=>{
    const card=node("article",undefined,"tile"),img=node("img");img.src=s.png;img.alt="";img.className="checker";
    const use=button("이 도장 쓰기",()=>startDialog(modeById("stamp"),{alias:s.owner,selectedStamp:s.id}),"primary");
    const save=button("PNG",async ()=>{
      try{
        const image=new Image();image.src=s.png;await image.decode();
        download(await blobOf(Photo.exportStamp(image,s)),filename(s.name,"도장")+".png");
      }catch(error){notify(errorMessage(error));}
    });
    const remove=button("삭제",()=>confirmAction("도장 삭제","이 도장을 도장 공방에서 삭제할까요? 이미 저장된 작품에는 사용한 도장이 남아 있어요.",async ()=>{
      await store.remove("stamps",s.id);if(stampEdit?.id===s.id)discardEditor();
      closeModal();updateFilters();renderStamps();notify("도장을 삭제했어요.");
    },"삭제"));
    card.append(img,node("h3",s.name),node("p",s.owner||"공용"),actions(use,button("편집",()=>editStamp(s)),save,remove));
    return card;
  }),"등록된 도장이 없어요. 카메라나 사진 선택으로 첫 도장을 만들어 보세요.");
}
