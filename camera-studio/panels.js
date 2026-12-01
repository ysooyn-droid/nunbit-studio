"use strict";

const observations=[
  ["spontaneous","자발적 시선 이동"],["attention","시각적 주의집중"],["tracking","시각 추적 반응"],
  ["choice","의도적 선택"],["interest","흥미 및 선호"],["affect","표정 및 정서적 반응"],
  ["refusal","거부 표현"],["support","지원 수준"],["memo","특이사항"]
];
function settingsDialog(live){
  if(live&&(!session||session.running))return;
  const mode=live?session.mode:Art.modes[0];
  const outer=node("div",undefined,"form-stack");
  const [aliasField,aliasInput]=inputField("이용인 별칭",live?session.alias:"",40);
  aliasInput.setAttribute("list","profiles-list");
  if(live&&mode.id==="together")aliasInput.readOnly=true;
  const place=node("div");
  const [modeField,inputMode]=choice("기본 그리기 입력",{pointer:"마우스",camera:"태블릿 전면 카메라"},"pointer");
  let form;
  function install(config,alias){
    form=settingsFields(mode,config,alias);place.replaceChildren(form.body);
    inputMode.value=config.inputMode||session?.inputMode||"pointer";
  }
  if(!live)outer.append(modeField);
  install(live?session.s:primarySettings(mode,""),aliasInput.value);
  aliasInput.addEventListener("change",()=>{
    if(live)install(form.read(),aliasInput.value.trim());
  });
  const load=button("설정 불러오기",()=>{
    const alias=aliasInput.value.trim();
    if(!findProfile(alias)){feedback("이 별칭으로 저장한 설정이 없습니다.");return;}
    install(primarySettings(mode,alias),alias);feedback(alias+" 설정을 불러왔어요.");
  });
  const save=button("이용인별 설정 저장",async ()=>{
    save.disabled=true;
    try{await saveProfile(aliasInput.value.trim(),{...form.read(),inputMode:inputMode.value});feedback("이용인 설정을 저장했어요.");}
    catch(error){feedback(errorMessage(error));}finally{save.disabled=false;}
  });
  const buttons=actions(load,save);
  if(live)buttons.append(button("현재 활동에 적용",()=>{
    const alias=aliasInput.value.trim();
    if(mode.id!=="together"){
      session.participants[session.turn]=alias;session.turnLog.alias=alias;
      session.project.participants=[...new Set([...session.originalParticipants,alias].filter(Boolean))];
    }
    session.apply(form.read());setStudioState(session);closeModal();notify("현재 활동에 설정을 적용했어요.");
  },"primary"));
  outer.append(node("p",live?"활동이 일시정지되어 있습니다. 설정을 적용한 뒤 재개할 수 있어요.":"별칭별로 반응과 감각 설정을 저장하고 시작 화면에서 불러올 수 있어요."),aliasField,buttons,place);
  if(!live){
    outer.append(box("기기별 데이터",actions(button("작품·설정·기록 백업",doBackup),button("백업 파일 복원",()=>$("restore-file").click()))),
      node("p","백업에는 별칭, 관찰, 도장, 작품이 포함됩니다. 시설에서 보호하는 위치에 보관하세요.","small"));
  }
  showModal("치료사 설정",outer,"settings");
}
function nextTurn(){
  if(!session||session.running||session.mode.id!=="together"||session.turn+1>=session.participants.length)return;
  const next=session.participants[session.turn+1];
  confirmAction("참여자 전환",next+" 님 차례로 전환할까요? 공유 캔버스는 이어집니다.",()=>{
    const prior={...session.s,stamp:""};
    const profile=findProfile(next);
    const nextConfig=profile?{...prior,...profile}:prior;
    nextConfig.background=session.project.background;
    nextConfig.template=session.project.template;
    if(!getStamp(nextConfig.stamp,next))nextConfig.stamp=primarySettings(session.mode,next).stamp;
    session.changeTurn(nextConfig);closeModal();notify(next+" 님 차례입니다. 재개를 누르면 그리기 시작해요.");
  },"다음 참여자");
}
async function doBackup(){
  try{
    const data=await store.backup();
    download(new Blob([JSON.stringify(data)],{type:"application/json"}),"눈빛공방-백업-"+new Date().toISOString().slice(0,10)+".json");
    feedback("백업 파일을 내려받았어요.");
  }catch(error){feedback(errorMessage(error));}
}
$("restore-file").addEventListener("change",async event=>{
  const file=event.target.files[0];event.target.value="";
  if(!file)return;
  try{
    if(file.size>512*1024*1024)throw new Error("512 MB 이하의 백업 파일을 선택해 주세요.");
    const raw=JSON.parse(await file.text());
    confirmAction("백업 복원","백업 항목을 이 기기의 자료에 추가합니다. 식별자가 같은 항목은 백업 내용으로 갱신됩니다.",async ()=>{
      const count=await store.restore(raw);closeModal();showPage(currentPage,false);notify(count+"개 항목을 복원했어요.");
    },"복원");
  }catch(error){feedback(error instanceof SyntaxError?"백업 파일을 읽을 수 없습니다.":errorMessage(error));}
});
function observationFields(notes={}){
  const wrap=node("div",undefined,"field-grid");
  const inputs={};
  for(const [key,title] of observations){
    const [field,input]=textareaField(title,String(notes[key]??""));wrap.append(field);inputs[key]=input;
  }
  return {wrap,read:()=>Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.value.trim()]))};
}
function finishDialog(ending){
  if(!session||session.running)return;
  const s=session;
  const body=node("div",undefined,"form-stack");
  const [titleField,title]=inputField("작품 제목",s.lastTitle||s.priorTitle||"",70);
  title.placeholder="제목 없는 작품";
  const obs=observationFields(s.notes);
  let save,without;
  const commit=async (withWork,replaceOriginal=false)=>{
    if(startBusy)return;
    const name=title.value.trim()||"제목 없는 작품";
    const date=new Date().toISOString();
    try{
      startBusy=true;save.disabled=true;if(without)without.disabled=true;
      const changes=[];
      let workId=s.lastWorkId;
      if(withWork){
        workId=replaceOriginal?s.originalWorkId:LocalData.id();
        const project=s.snapshot(),images=await loadImages(project.assets);
        const preview=Photo.canvas(Art.W,Art.H);Art.render(preview,project,images);
        const work={id:workId,title:name,date,owner:s.mode.id==="together"?(s.participants[0]||""):s.alias,
          preview:preview.toDataURL("image/png"),project};
        changes.push({key:"works",value:work});
      }
      if(ending){
        const log={id:LocalData.id(),...s.log(),notes:obs.read(),workId:workId||null};
        changes.push({key:"logs",value:log});
      }
      await store.write(changes);
      s.lastWorkId=workId;s.lastTitle=name;s.notes=obs.read();updateFilters();
      if(ending){
        leaveStudio();
        notify(withWork?"작품과 활동 기록을 저장했어요.":"활동 기록을 저장했어요.");
      }
      else{closeModal();notify("작품을 갤러리에 저장했어요.");}
    }catch(error){feedback(errorMessage(error));}
    finally{startBusy=false;save.disabled=false;if(without)without.disabled=false;}
  };
  save=button(ending?"작품과 기록 저장 후 종료":"갤러리에 작품 저장",()=>commit(true),"primary");
  const bar=actions(save,
    button("PNG",async ()=>{try{await exportWork(s.snapshot(),await loadImages(s.project.assets),title.value,false);}catch(e){feedback(errorMessage(e));}}),
    button("인쇄용 PNG",async ()=>{try{await exportWork(s.snapshot(),await loadImages(s.project.assets),title.value,true);}catch(e){feedback(errorMessage(e));}}));
  if(store.token)bar.append(button("Google 계정 다시 연결",()=>store.requestAuthorization?.()));
  if(s.originalWorkId)bar.append(button(ending?"원본 작품에 저장하고 종료":"원본 작품에 저장",()=>commit(true,true)));
  if(ending){
    without=button("기록만 저장하고 종료",()=>commit(false));
    const details=node("details");details.append(node("summary","치료사 관찰 기록 (선택)"),obs.wrap);
    body.append(node("p","활동 기록은 종료 시 저장됩니다."),titleField,details,bar,actions(without,button("돌아가기",()=>{if(!startBusy)closeModal();})));
  }else body.append(titleField,bar);
  showModal(ending?"활동 종료":"작품 저장",body,ending?"finish":"save");
}
function renderGallery(){
  const filter=$("gallery-filter").value;
  const entries=[...store.data.works].filter(w=>!filter||w.owner===filter||w.project.participants.includes(filter)).sort((a,b)=>b.date.localeCompare(a.date));
  const cards=entries.map(w=>{
    const tile=node("article",undefined,"tile"),image=node("img");image.src=w.preview;image.alt="";image.loading="lazy";
    const person=w.project.participants.join(", ")||w.owner||"별칭 없음";
    tile.append(image,node("h3",w.title),node("p",person+" · "+dateText(w.date)),
      actions(button("이어 그리기",()=>startDialog(modeById(w.project.mode),{alias:w.owner,project:w.project,priorTitle:w.title,workId:w.id}),"primary"),
        button("PNG",()=>download(pngBlob(w.preview),filename(w.title,"눈빛공방 작품")+".png")),
        button("인쇄용 PNG",async ()=>{
          try{await exportWork(w.project,await loadImages(w.project.assets),w.title,true);}
          catch(error){notify(errorMessage(error));}
        }),
        button("삭제",()=>confirmAction("작품 삭제","이 작품을 갤러리에서 삭제할까요?",async ()=>{
          await store.remove("works",w.id);closeModal();updateFilters();renderGallery();notify("작품을 삭제했어요.");
        },"삭제"))));
    return tile;
  });
  clearAndAppend($("gallery-list"),cards,"저장된 작품이 없어요. 활동 화면에서 작품을 저장해 보세요.");
}
function heatmap(zones){
  const map=node("div",undefined,"heat-grid"),max=Math.max(1,...zones);
  const rows=["위","가운데","아래"],cols=["왼쪽","가운데","오른쪽"];
  zones.forEach((value,i)=>{
    const cell=node("span",String(value));
    cell.style.background="hsl(273 37% "+(95-37*value/max)+"%)";
    cell.title=rows[Math.floor(i/3)]+" · "+cols[i%3]+" · "+value+"회";
    cell.setAttribute("aria-label",cell.title);map.append(cell);
  });
  return map;
}
function renderPath(path,turn){
  const chart=Photo.canvas(600,338),g=chart.getContext("2d");
  chart.setAttribute("role","img");chart.setAttribute("aria-label","반응 위치와 별도로 표집한 그림판 입력 경로. "+path.filter(p=>!turn||p[3]===turn).length+"개 지점.");
  g.lineWidth=2;
  let prior;
  for(const p of path){
    const [ms,x,y,order]=p;
    if(turn&&turn!==order){prior=null;continue;}
    const xx=x/Art.W*600,yy=y/Art.H*338;
    g.strokeStyle=Art.palette[(order+3)%Art.palette.length][1];g.fillStyle="#694f7a";
    if(prior&&prior.order===order&&ms-prior.ms<460&&Math.hypot(xx-prior.x,yy-prior.y)<160){
      g.beginPath();g.moveTo(prior.x,prior.y);g.lineTo(xx,yy);g.stroke();
    }
    g.fillRect(xx-1,yy-1,3,3);prior={x:xx,y:yy,ms,order};
  }
  return chart;
}
function countText(count){return "표현 "+count.marks+"회 · 포인팅 "+count.point+"회 · 트래킹 "+count.track+"회 · 주시 "+count.dwell+"회 · 목표물 접근 "+count.target+"회";}
function formatConfig(values){
  const definitions=Studio.groups.flatMap(([,group])=>group).concat([
    ["stamp","도장","text"],["template","도안","select",Art.templates],
    ["tool","그리기 도구","select",{paint:"물감",light:"빛",stamp:"도장",flower:"꽃",space:"별"}]
  ]);
  return definitions.filter(([key])=>Object.hasOwn(values,key)).map(([key,label,type,opts,,,unit])=>{
    const value=values[key];
    let description=value;
    if(type==="select")description=Object.hasOwn(opts,value)?opts[value]:value;
    if(type==="checkbox")description=value?"켜짐":"꺼짐";
    if(type==="range")description=value+(unit||"");
    if(key==="stamp")description=store.data.stamps.find(s=>s.id===value)?.name||(value?"등록 도장":"기본 하트 도장");
    return label+"  "+description;
  }).join("\n");
}
function populateRecord(el,l,filter){
  const turns=l.turns.filter(t=>!filter||t.alias===filter);
  const total=filter?turns.reduce((agg,t)=>{
    for(const key of ["marks","point","track","dwell","target"])agg[key]+=t.count[key];
    agg.zones=agg.zones.map((z,i)=>z+t.count.zones[i]);return agg;
  },{marks:0,point:0,track:0,dwell:0,target:0,zones:Array(9).fill(0)}):l.count;
  const view=node("div",undefined,"record-body");
  view.append(node("p","세션 경과 "+shortTime(l.elapsed)+" · 활동 진행 "+shortTime(filter?turns.reduce((n,t)=>n+t.runMs,0):l.runMs)+
    " · 입력 활성 활동 "+shortTime(filter?turns.reduce((n,t)=>n+t.activeMs,0):l.activeMs)),
    node("p",countText(total)));
  const charts=node("div",undefined,"record-layout");
  const heat=node("div"),path=node("div");
  heat.append(node("h3","화면 영역별 반응"),heatmap(total.zones));
  path.append(node("h3",l.input==="camera"?"카메라 추정 좌표 경로":"커서 이동 경로"),renderPath(l.path,filter?turns[0]?.order:undefined));
  charts.append(heat,path);view.append(charts);
  for(const t of turns){
    const details=node("details");
    details.append(node("summary",t.order+"번째 · "+(t.alias||"별칭 없음")+" · "+shortTime(t.runMs)));
    details.append(node("p",countText(t.count)));
    for(const s of t.settings)details.append(node("pre",shortTime(s.at)+" 시점\n"+formatConfig(s.values)));
    view.append(details);
  }
  const work=store.data.works.find(w=>w.id===l.workId);
  if(work){
    const img=node("img");img.src=work.preview;img.alt=work.title;img.className="works-preview";
    const details=node("details");details.append(node("summary","완성 작품 · "+work.title),img);view.append(details);
  }else if(l.workId)view.append(node("p","연결된 작품을 이 기기에서 찾을 수 없어요.","small"));
  const notes=observationFields(l.notes);
  const notePane=node("details");notePane.append(node("summary","치료사 관찰"),notes.wrap);
  const save=button("관찰 저장",async ()=>{
    save.disabled=true;
    try{await store.put("logs",{...l,notes:notes.read()});notify("관찰을 저장했어요.");}
    catch(error){notify(errorMessage(error));}finally{save.disabled=false;}
  },"primary");
  notePane.append(save);view.append(notePane);
  view.append(actions(
    button("기록 JSON 저장",()=>{
      const saved=store.data.logs.find(x=>x.id===l.id)||l;
      download(new Blob([JSON.stringify(saved,null,2)],{type:"application/json"}),"눈빛공방-활동-"+saved.date.slice(0,10)+".json");
    }),
    button("기록 삭제",()=>confirmAction("활동 기록 삭제","이 활동 기록을 삭제할까요?",async ()=>{
      await store.remove("logs",l.id);closeModal();updateFilters();renderRecords();notify("활동 기록을 삭제했어요.");
    },"삭제"))));
  el.append(view);
}
function renderRecords(){
  const filter=$("record-filter").value;
  const logs=store.data.logs.filter(l=>!filter||l.participants.includes(filter)).sort((a,b)=>b.date.localeCompare(a.date));
  const segments=logs.flatMap(l=>filter?l.turns.filter(t=>t.alias===filter):[l]);
  const stats=[
    [logs.length+"회","활동 세션"],[shortTime(segments.reduce((n,l)=>n+l.activeMs,0)),"입력 활성 활동"],
    [segments.reduce((n,l)=>n+l.count.dwell,0)+"회","주시 반응"],[segments.reduce((n,l)=>n+l.count.target,0)+"회","목표물 접근"]
  ];
  $("record-summary").replaceChildren(...stats.map(([value,label])=>{
    const div=node("div",undefined,"stat");div.append(node("strong",value),node("span",label));return div;
  }));
  clearAndAppend($("record-list"),logs.map(l=>{
    const details=node("details",undefined,"panel record");
    details.append(node("summary",modeById(l.mode).name+" · "+(l.participants.join(", ")||"별칭 없음")+" · "+dateText(l.date)));
    details.addEventListener("toggle",()=>{if(details.open&&!details.querySelector(".record-body"))populateRecord(details,l,filter);});
    return details;
  }),"기록된 활동이 없어요. 세션을 종료하면 여기에 표시됩니다.");
}
