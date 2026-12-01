"use strict";

const $=(id)=>document.getElementById(id);
const node=(name,text,className)=>{
  const element=document.createElement(name);
  if(text!==undefined)element.textContent=text;
  if(className)element.className=className;
  return element;
};
function button(text,onClick,kind=""){
  const b=node("button",text,"button "+kind);
  b.type="button";b.addEventListener("click",onClick);return b;
}
function actions(...children){
  const div=node("div",undefined,"actions");div.append(...children);return div;
}
function choice(label,options,value){
  const field=node("label",label);
  const select=document.createElement("select");
  for(const [key,title] of Object.entries(options)){
    const option=node("option",title);option.value=key;select.append(option);
  }
  select.value=value;
  field.append(select);return [field,select];
}
function fields(definitions,values,onChange=()=>{}){
  const wrap=node("div",undefined,"field-grid");
  const controls={};
  for(const [key,label,type,a,b,step,unit] of definitions){
    if(type==="select"){
      const [field,select]=choice(label,a,values[key]);select.name=key;
      wrap.append(field);controls[key]=select;
    }else{
      const input=node("input");input.type=type;input.name=key;
      const field=node("label",label);
      if(type==="checkbox"){
        input.checked=Boolean(values[key]);
        field.className="check";field.prepend(input);
      }else{
        if(type==="range"||type==="number"){input.min=a;input.max=b;input.step=step||1;}
        input.value=values[key]??"";
        if(type==="range"){
          const head=node("span",label,"range-head");
          const out=node("output",input.value+(unit||""));
          head.append(out);field.replaceChildren(head);
          input.addEventListener("input",()=>{out.value=input.value+(unit||"");});
        }
        field.append(input);
      }
      wrap.append(field);controls[key]=input;
    }
    controls[key].addEventListener("input",()=>onChange(key));
  }
  const read=()=>Object.fromEntries(Object.entries(controls).map(([key,c])=>{
    let value=c.value;
    if(c.type==="checkbox")value=c.checked;
    if(c.type==="range"||c.type==="number"){
      value=Math.min(Number(c.max),Math.max(Number(c.min),Number(value)));
    }
    return [key,value];
  }));
  return {wrap,controls,read};
}
function inputField(label,value="",max=60){
  const field=node("label",label);
  const input=node("input");input.value=value;input.maxLength=max;field.append(input);
  return [field,input];
}
function textareaField(label,value="",max=450){
  const field=node("label",label),input=node("textarea",value);
  input.rows=2;input.maxLength=max;field.append(input);return [field,input];
}
function box(title,child){
  const field=node("fieldset");field.append(node("legend",title),child);return field;
}
function clearAndAppend(parent,children,message){
  parent.replaceChildren(...(children.length?children:[node("p",message,"empty")]));
}
const store=new WorkspaceStorage.Store(new LocalData.Store());
const studioElements={surface:$("surface"),canvas:$("artwork"),target:$("tracking-target"),dwell:$("dwell-marker"),palette:$("palette")};
const modal=$("modal");
let currentPage="home", session, searchToast, startBusy=false;
const dateText=value=>new Date(value).toLocaleString("ko-KR",{dateStyle:"medium",timeStyle:"short"});
const shortTime=ms=>{
  const seconds=Math.max(0,Math.floor(ms/1000));
  return (seconds>=60?Math.floor(seconds/60)+"분 ":"")+seconds%60+"초";
};
const modeById=id=>Art.modes.find(m=>m.id===id);
function notify(message){
  clearTimeout(searchToast);
  const inStudio=session||document.fullscreenElement;
  if(inStudio){
    $("stage-note").textContent=message;
    searchToast=setTimeout(()=>{$("stage-note").textContent="";},3400);
  }else{
    $("toast").textContent=message;$("toast").hidden=false;
    searchToast=setTimeout(()=>{$("toast").hidden=true;},4600);
  }
}
function feedback(message){
  const area=$("dialog-feedback");
  if(modal.open&&area)area.textContent=message;
  else notify(message);
}
function errorMessage(error){return error?.name==="QuotaExceededError"?"브라우저 저장 공간이 부족합니다. 백업을 내려받고 공간을 확보해 주세요.":error?.message||"작업을 완료할 수 없습니다.";}
function showModal(title,content){
  $("modal-title").textContent=title;
  const status=node("p",undefined,"small");status.id="dialog-feedback";status.setAttribute("role","status");
  $("modal-content").replaceChildren(content,status);
  if(!modal.open)modal.showModal();
  $("close-modal").focus();
}
function closeModal(){
  if(modal.open)modal.close();
}
$("close-modal").addEventListener("click",()=>{if(!startBusy)closeModal();});
modal.addEventListener("cancel",event=>{if(startBusy)event.preventDefault();});
function confirmAction(title,message,action,confirmText="확인"){
  const body=node("div",undefined,"form-stack");
  const yes=button(confirmText,async ()=>{
    yes.disabled=true;
    try{await action();}catch(error){feedback(errorMessage(error));}finally{yes.disabled=false;}
  },"warning");
  body.append(node("p",message),actions(yes,button("취소",closeModal)));
  showModal(title,body,"confirm");
}
function aliases(){
  return [...new Set([
    ...store.data.profiles.map(p=>p.alias),...store.data.stamps.map(s=>s.owner),
    ...store.data.works.flatMap(w=>[w.owner,...w.project.participants]),...store.data.logs.flatMap(l=>l.participants)
  ].filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ko"));
}
function updateFilters(){
  $("profiles-list").replaceChildren(...aliases().map(a=>new Option(a,a)));
  for(const key of ["stamp","gallery","record"]){
    const select=$(key+"-filter"),prior=select.value;
    select.replaceChildren(new Option("전체",""),...aliases().map(a=>new Option(a,a)));
    select.value=aliases().includes(prior)?prior:"";
  }
}
function showPage(page,focus=true){
  if(session)return;
  if(currentPage==="stamps"&&page!=="stamps")leaveStampPage();
  currentPage=page;
  for(const key of ["home","stamps","gallery","records"])$("page-"+key).hidden=key!==page;
  for(const b of document.querySelectorAll("nav [data-page]")){
    if(b.dataset.page===page)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");
  }
  updateFilters();
  if(page==="stamps")renderStamps();
  if(page==="gallery")renderGallery();
  if(page==="records")renderRecords();
  if(focus){$("main").focus({preventScroll:true});window.scrollTo(0,0);}
}
function download(blob,name){
  const url=URL.createObjectURL(blob),a=node("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2500);
}
const filename=(name,fallback)=>name.replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").trim().slice(0,70)||fallback;
const blobOf=canvas=>new Promise((resolve,reject)=>canvas.toBlob(blob=>{
  if(blob)resolve(blob);else reject(new Error("PNG를 만들 수 없습니다."));
},"image/png"));
function pngBlob(data){
  const raw=atob(data.split(",")[1]);
  return new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:"image/png"});
}
async function exportWork(project,images,title,large){
  const scale=large?3:1;
  const canvas=Photo.canvas(Art.W*scale,Art.H*scale);
  Art.render(canvas,project,images);
  download(await blobOf(canvas),filename(title,"눈빛공방 작품")+(large?"-인쇄":"")+".png");
}
async function loadImages(assets){
  const results=Object.create(null);
  await Promise.all(Object.entries(assets).map(async ([id,src])=>{
    const image=new Image();image.src=src;
    try{await image.decode();results[id]=image;}catch{}
  }));
  return results;
}
function findProfile(alias){return store.data.profiles.find(p=>p.alias===alias)?.settings;}
function availableStamps(alias){return store.data.stamps.filter(s=>!s.owner||s.owner===alias);}
function getStamp(id,alias){
  if(!id)return null;
  return availableStamps(alias).find(s=>s.id===id)||null;
}
function primarySettings(mode,alias,project){
  const config=Studio.settingsFor(mode,findProfile(alias));
  if(project){config.background=project.background;config.template=project.template;}
  if(mode.id==="stamp"||mode.id==="decorate"||mode.id==="together"){
    if(!getStamp(config.stamp,alias)){
      const list=availableStamps(alias);
      const personal=list.find(s=>s.owner&&s.owner===alias);
      config.stamp=(personal||list.at(-1))?.id||"";
    }
  }
  return config;
}
function settingsFields(mode,config,alias){
  const body=node("div",undefined,"form-stack");
  const chunks=Studio.groups.map(([title,group])=>{
    const part=fields(group,config);body.append(box(title,part.wrap));return part;
  });
  let stampDropdown;
  const extraDefs=[];
  if(mode.id==="decorate")extraDefs.push(["template","도안","select",Art.templates]);
  if(["decorate","together"].includes(mode.id))extraDefs.push(["tool","그리기 도구","select",{paint:"물감",stamp:"도장",light:"빛",flower:"꽃",space:"별"}]);
  if(["stamp","decorate","together"].includes(mode.id)){
    const opts=Object.assign(Object.create(null),{"":"기본 하트 도장"});
    for(const s of availableStamps(alias))opts[s.id]=s.name+(s.owner?"":" (공용)");
    extraDefs.push(["stamp","사용할 도장","select",opts]);
  }
  if(extraDefs.length){
    const extra=fields(extraDefs,config);
    body.prepend(box("활동 도구",extra.wrap));chunks.push(extra);stampDropdown=extra.controls.stamp;
    if(stampDropdown&&!stampDropdown.value)stampDropdown.value="";
  }
  return {body,read:()=>Object.assign({...config},...chunks.map(c=>c.read()))};
}
async function saveProfile(alias,config){
  if(!alias)throw new Error("이용인 별칭을 입력해 주세요.");
  const prior=store.data.profiles.find(p=>p.alias===alias);
  let id=prior?.id;
  if(!id&&store.token){
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(alias));
    id="profile-"+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
  }
  await store.put("profiles",{id:id||LocalData.id(),alias,settings:LocalData.safeSettings(config)});
  updateFilters();
}
function parseParticipants(value){
  const items=value.split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
  if(items.length<2||items.length>12||items.some(i=>i.length>40)||new Set(items).size!==items.length){
    throw new Error("서로 다른 별칭 2~12개를 쉼표 또는 줄바꿈으로 구분해 주세요. 별칭 하나는 40자까지 입력할 수 있어요.");
  }
  return items;
}
function startDialog(mode,{alias="",project=null,priorTitle="",selectedStamp="",workId=null}={}){
  const body=node("div",undefined,"form-stack");
  const together=mode.id==="together";
  const [aliasField,aliasInput]=together?
    textareaField("참여 순서 · 별칭을 쉼표 또는 줄바꿈으로 구분",project?.participants.join(", ")||alias,540):
    inputField("이용인 별칭 (선택)",alias,40);
  if(!together)aliasInput.setAttribute("list","profiles-list");
  const mainAlias=()=>together?aliasInput.value.split(/[,\n]/)[0].trim():aliasInput.value.trim();
  const settings=node("details");
  settings.append(node("summary","브러시·시선 반응 설정"));
  let config=primarySettings(mode,mainAlias(),project);
  if(getStamp(selectedStamp,mainAlias()))config.stamp=selectedStamp;
  let controls;
  function install(){
    controls=settingsFields(mode,config,mainAlias());
    settings.children[1]?.remove();settings.append(controls.body);
    response.value=config.response;
  }
  const [responseField,response]=choice("반응 방식",Studio.labels,config.response);
  response.oninput=()=>{config={...controls.read(),response:response.value};install();};
  settings.addEventListener("input",()=>{response.value=controls.read().response;});
  aliasInput.addEventListener("change",()=>{
    const name=mainAlias();
    const profile=findProfile(name);
    config=profile?primarySettings(mode,name,project):{...controls.read(),stamp:primarySettings(mode,name,project).stamp};
    if(getStamp(selectedStamp,name))config.stamp=selectedStamp;
    install();
  });
  install();
  const [inputModeField,inputMode]=choice("그리기 입력",{pointer:"마우스",camera:"태블릿 전면 카메라"},config.inputMode||"pointer");
  inputMode.id="art-input-mode";
  aliasInput.addEventListener("change",()=>{inputMode.value=findProfile(mainAlias())?.inputMode||"pointer";});
  const screen=node("label","전체화면으로 시작","check"),full=node("input");full.type="checkbox";screen.prepend(full);
  const start=button(project?"이어 그리기 시작":"활동 시작",()=>{
    try{
      const participants=together?parseParticipants(aliasInput.value):[mainAlias()];
      const values={...controls.read(),response:response.value};
      if(inputMode.value==="camera"&&(location.protocol==="file:"||!window.isSecureContext)){
        feedback("태블릿 전면 카메라를 쓰려면 GitHub Pages의 HTTPS 주소에서 앱을 열어 주세요.");
        return;
      }
      startStudio(mode,values,participants,project?structuredClone(project):null,priorTitle,inputMode.value,workId);
      if(full.checked)toggleFullscreen();
    }catch(error){feedback(errorMessage(error));}
  },"primary");
  body.append(node("p",mode.desc),aliasField,responseField,inputModeField,settings,screen,
    node("p","활동 중 P 또는 Esc 키를 누르면 일시정지하고 치료사 메뉴가 열려요.","small"),
    actions(start,button("취소",closeModal)));
  showModal(mode.name,body,"start");
}
function setStudioState(s){
  $("studio-controls").hidden=s.running||Boolean(s.cameraPreparing);
  $("camera-gaze-pause").hidden=!(s.running&&s.inputMode==="camera");
  $("camera-gaze-recalibrate").hidden=s.inputMode!=="camera";
  if(!s.running)s.camera?.lose(false);
  $("studio-title").textContent=s.mode.name;
  $("studio-status").textContent=(s.alias?s.alias+" · ":"")+"일시정지 · "+shortTime(s.runMs)+" 진행";
  $("next-turn").hidden=s.mode.id!=="together";
  $("next-turn").disabled=s.turn+1>=s.participants.length;
  $("next-turn").textContent=s.turn+1<s.participants.length?"다음 참여자 · "+s.participants[s.turn+1]:"마지막 참여자";
  if(s.running)studioElements.surface.focus({preventScroll:true});
  else if(!s.cameraPreparing)$("resume").focus();
}
function startStudio(mode,config,participants,project,priorTitle,inputMode="pointer",workId=null){
  if(currentPage==="stamps")leaveStampPage();
  closeModal();$("toast").hidden=true;
  $("shell").hidden=true;$("studio").hidden=false;$("stage-note").textContent="";
  session=new Studio.Session(studioElements,mode,config,participants,project,{
    state:setStudioState,stamp:getStamp,inputMode,
    cameraCanResume:s=>{
      if(s.camera)return s.camera.canResume();
      if(!s.cameraPreparing)launchCamera(s);
      return false;
    },
    limit:()=>notify("설정한 활동 시간이 지났어요. 작품 저장 또는 활동 종료를 선택할 수 있어요."),
    color:name=>notify(name+" 색을 선택했어요.")
  });
  session.priorTitle=priorTitle;session.originalWorkId=workId;
  if(inputMode==="camera")launchCamera(session);
}
async function launchCamera(s){
  if(s.cameraPreparing||s.destroyed)return;
  if(s.camera){s.camera.prepare();return;}
  if(location.protocol==="file:"||!window.isSecureContext){
    notify("카메라 시선은 GitHub Pages의 HTTPS 주소에서 시작해 주세요. PC에서는 localhost도 사용할 수 있어요.");
    return;
  }
  s.cameraPreparing=true;setStudioState(s);
  $("camera-gaze-setup").hidden=false;
  $("camera-gaze-action").hidden=false;
  $("camera-gaze-action").disabled=true;
  $("camera-gaze-status").textContent="카메라 시선 기능을 불러오는 중이에요.";
  $("camera-gaze-cancel").onclick=()=>{
    s.cameraPreparing=false;$("camera-gaze-setup").hidden=true;setStudioState(s);
  };
  try{
    const {StudioCamera}=await import("./gaze-assets/studio-camera.js");
    if(session!==s||!s.cameraPreparing)return;
    if(document.hidden){s.cameraPreparing=false;$("camera-gaze-setup").hidden=true;setStudioState(s);return;}
    s.cameraPreparing=false;
    s.camera=new StudioCamera(s,setStudioState,notify);
    s.camera.prepare();
  }catch{
    if(session!==s||!s.cameraPreparing)return;
    $("camera-gaze-status").textContent="카메라 실행 파일을 불러올 수 없어요. gaze-assets 폴더 전체가 배포됐는지 확인해 주세요.";
  }
}
async function toggleFullscreen(){
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }catch{notify("이 브라우저에서 전체화면을 열 수 없습니다. F11 키도 사용할 수 있어요.");}
}
document.addEventListener("fullscreenchange",()=>{
  const active=Boolean(document.fullscreenElement);
  $("full").textContent=active?"전체화면 해제":"전체화면";
  if(session&&session.wasFull&&!active&&session.running)session.pause();
  if(session)session.wasFull=active;
});
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden||!session)return;
  if(session.running)session.pause();
  session.camera?.suspend();
});
window.addEventListener("pagehide",()=>session?.camera?.suspend());
window.addEventListener("blur",()=>{if(session?.running)session.pause();});
function askClear(){
  if(!session||session.running)return;
  confirmAction("전체 지우기","현재 캔버스의 표현을 지울까요? 실행 취소로 되돌릴 수 있어요.",()=>{
    session.clear();closeModal();notify("캔버스를 지웠어요.");
  },"지우기");
}
function undoMark(){
  if(!session||session.running)return;
  notify(session.undo()?"실행을 취소했어요.":"되돌릴 작업이 없어요.");
}
function leaveStudio(){
  session.destroy();session=null;
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  $("studio").hidden=true;$("shell").hidden=false;closeModal();showPage("home");
}
function addActivityCards(){
  for(const mode of Art.modes){
    const card=node("button",undefined,"activity-card");
    card.type="button";card.dataset.mode=mode.id;
    card.style.setProperty("--card",mode.bg);card.style.setProperty("--tone",mode.hue);
    const cover=Photo.canvas(180,165);cover.setAttribute("aria-hidden","true");Art.cover(cover,mode);
    const label=node("span");
    label.append(node("span",mode.name,"title"),node("span",mode.desc,"description"));
    const arrow=node("span","↗","card-arrow");arrow.setAttribute("aria-hidden","true");
    card.append(cover,label,arrow);card.addEventListener("click",()=>startDialog(mode));$("activity-grid").append(card);
  }
  for(const [name,color] of Art.palette){
    const b=button(name,()=>{
      if(session?.running&&session.mode.id==="color")session.setColor(color);
    });
    b.className="gaze-color";b.textContent="";b.style.setProperty("--swatch",color);
    b.tabIndex=-1;b.dataset.color=color;b.dataset.name=name;b.setAttribute("aria-label",name);
    studioElements.palette.append(b);
  }
}
function shortcutGuide(){
  const keys=[["P / Space / Esc","일시정지"],["P / Space","일시정지 후 재개"],["F","전체화면 전환"],
    ["S","치료사 설정"],["Z","실행 취소"],["Delete","전체 지우기 확인"],["W","작품 저장"],["N","다음 참여자"],["E","활동 종료"]];
  const body=node("div",undefined,"form-stack"),list=node("ul",undefined,"shortcut-list");
  for(const [key,value] of keys){const li=node("li");li.append(node("kbd",key),document.createTextNode(" "+value));list.append(li);}
  body.append(node("p","활동 중에는 캔버스만 표시됩니다. 치료사 조작을 하려면 먼저 P 또는 Esc 키로 일시정지하세요."),list);
  showModal("키보드 안내",body,"help");
}
function init(){
  WorkspaceStorage.mount(store,()=>{
    if(currentPage==="stamps")leaveStampPage();
    showPage(currentPage,false);
  });
  addActivityCards();
  for(const b of document.querySelectorAll("[data-page]"))b.addEventListener("click",()=>showPage(b.dataset.page));
  $("settings-home").onclick=()=>settingsDialog(false);
  $("help-home").onclick=shortcutGuide;
  $("resume").onclick=()=>session?.resume();
  $("camera-gaze-pause").onclick=()=>session?.pause();
  $("camera-gaze-recalibrate").onclick=()=>{if(session)launchCamera(session);};
  $("undo").onclick=undoMark;$("clear").onclick=askClear;$("full").onclick=toggleFullscreen;
  $("settings-live").onclick=()=>settingsDialog(true);$("next-turn").onclick=nextTurn;
  $("save-work").onclick=()=>finishDialog(false);$("end").onclick=()=>finishDialog(true);
  $("stamp-filter").onchange=renderStamps;$("gallery-filter").onchange=renderGallery;
  $("record-filter").onchange=renderRecords;
  document.addEventListener("keydown",event=>{
    if(!session||modal.open||event.repeat||event.altKey||event.metaKey||event.ctrlKey||
      /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))return;
    const key=event.key.toLowerCase();
    if(!session.running&&(key===" "||key==="enter")&&event.target.closest("button"))return;
    if(key==="escape"&&session.running){event.preventDefault();session.pause();return;}
    if(key==="p"||key===" "){
      event.preventDefault();if(session.running)session.pause();else session.resume();return;
    }
    if(key==="f"){event.preventDefault();toggleFullscreen();return;}
    if(session.running)return;
    const shortcuts={s:()=>settingsDialog(true),z:undoMark,delete:askClear,w:()=>finishDialog(false),n:nextTurn,e:()=>finishDialog(true)};
    if(shortcuts[key]){event.preventDefault();shortcuts[key]();}
  },true);
  store.ready.then(()=>{updateFilters();showPage(currentPage,false);}).catch(error=>notify("이 브라우저에서 저장소를 열 수 없습니다. "+errorMessage(error)));
}
document.addEventListener("DOMContentLoaded",init);
