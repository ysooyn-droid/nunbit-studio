"use strict";

const Studio = (() => {
  const defaults = {
    response:"point", size:54, stampSize:144, dwell:850, sensitivity:48, interval:155,
    minTravel:13, smoothing:34, targetSize:110, speed:42, direction:"orbit", targetShape:"butterfly",
    background:"#201a2b", color:"#e9a2b6", randomColor:true, sounds:false, volume:24,
    intensity:55, cursor:true, minutes:0, low:false, template:"tree", tool:"paint", stamp:""
  };
  const labels = {point:"포인팅",track:"트래킹",dwell:"주시",target:"목표물 추적"};
  const groups = [
    ["시선 반응",[
      ["response","반응 방식","select",labels],["dwell","주시 시간","range",300,3000,50," ms"],
      ["sensitivity","반응 민감도","range",1,100,1,"%"],["interval","최소 반응 간격","range",35,1400,5," ms"],
      ["minTravel","최소 이동 거리","range",1,100,1," px"],["smoothing","이동 평활화","range",0,95,1,"%"],
      ["cursor","마우스 커서 표시","checkbox"],["minutes","활동 시간 (분, 0은 제한 없음)","number",0,120]
    ]],
    ["그리기·감각 설정",[
      ["size","브러시 크기","range",10,170,1," px"],["stampSize","도장 크기","range",30,320,1," px"],
      ["background","배경 색상","color"],["color","물감 색상","color"],["randomColor","무작위 색상","checkbox"],
      ["low","저자극 모드","checkbox"],["sounds","효과음","checkbox"],
      ["volume","음량","range",0,100,1,"%"],["intensity","시각효과 강도","range",0,100,1,"%"]
    ]],
    ["움직이는 목표물",[
      ["targetShape","목표물 모양","select",{butterfly:"나비",star:"별",ball:"공"}],
      ["targetSize","목표물 크기","range",40,210,1," px"],["speed","이동 속도","range",4,100,1,"%"],
      ["direction","이동 방향","select",{orbit:"타원",reverse:"역타원",horizontal:"좌우",vertical:"상하"}]
    ]]
  ];
  const W=Art.W,H=Art.H;
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const blankCount=()=>({marks:0,point:0,track:0,dwell:0,target:0,zones:Array(9).fill(0)});
  let audio;
  function prepareSound(s){
    if(!s.sounds || s.low)return;
    try{audio ||= new AudioContext();audio.resume().catch(()=>{});}catch{}
  }
  function sound(s){
    if(!audio || audio.state!=="running" || !s.sounds || s.low || !s.volume)return;
    const t=audio.currentTime,o=audio.createOscillator(),g=audio.createGain();
    o.type="sine";o.frequency.value=540;
    g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(s.volume/100*.045,t+.025);
    g.gain.exponentialRampToValueAtTime(.0001,t+.14);
    o.connect(g).connect(audio.destination);o.start(t);o.stop(t+.15);
  }
  function settingsFor(mode,profile){
    const s={...defaults,...profile};
    s.response=profile?.response||mode.response;
    if(!profile?.background && ["flower","color","decorate"].includes(mode.id))s.background="#f1e6ef";
    if(!profile?.background && mode.id==="space")s.background="#181833";
    return s;
  }
  class Session {
    constructor(el,mode,config,participants,project,hooks){
      this.el=el;this.mode=mode;this.s={...config};this.hooks=hooks;this.inputMode=hooks.inputMode||"pointer";
      this.participants=[...participants];this.turn=0;this.images=Object.create(null);
      this.project=project||{mode:mode.id,background:config.background,template:config.template,commands:[],assets:{},participants:[]};
      this.history=[];this.groupStart=0;this.groupAt=-Infinity;
      this.originalParticipants=[...this.project.participants];
      this.project.participants=[...new Set([...this.originalParticipants,this.alias].filter(Boolean))];
      this.startedAt=new Date().toISOString();this.startTime=performance.now();this.runMs=0;this.activeMs=0;
      this.records=[];this.path=[];this.moveNumber=0;this.count=blankCount();this.useTurn();this.lastSample=-Infinity;
      this.tick=this.tick.bind(this);this.move=this.move.bind(this);this.leave=this.leave.bind(this);
      this.observer=new ResizeObserver(()=>this.resize());
      this.observer.observe(el.surface);
      if(this.inputMode==="pointer"){
        el.surface.addEventListener("pointermove",this.move);
        el.surface.addEventListener("pointerleave",this.leave);
        el.surface.addEventListener("pointercancel",this.leave);
      }
      this.resize();this.apply(config,true);
      if(this.inputMode==="camera"){this.running=false;this.hooks.state(this);}
      else this.resume();
    }
    useTurn(){
      this.turnLog={alias:this.alias,runMs:0,activeMs:0,count:blankCount(),settings:[],order:this.records.length+1};
      this.records.push(this.turnLog);
    }
    get alias(){return this.participants[this.turn]||"";}
    get targetMode(){return this.s.response==="target";}
    get markingKind(){
      if(this.mode.id==="decorate"||this.mode.id==="together")return this.s.tool;
      return {light:"light",flower:"flower",space:"space",stamp:"stamp",chase:"target",color:"fill"}[this.mode.id]||"paint";
    }
    resize(){
      const scale=Math.min(this.el.surface.clientWidth/W,this.el.surface.clientHeight/H);
      if(scale<=0)return;
      this.scale=scale;
      this.offsetX=(this.el.surface.clientWidth-W*scale)/2;
      this.offsetY=(this.el.surface.clientHeight-H*scale)/2;
      this.el.surface.style.setProperty("--art-width",W*scale+"px");
      this.el.surface.style.setProperty("--art-height",H*scale+"px");
      const density=Math.min(2.5,Math.max(1,scale*devicePixelRatio));
      const w=Math.round(W*density),h=Math.round(H*density);
      if(this.el.canvas.width!==w || this.el.canvas.height!==h){
        this.el.canvas.width=w;this.el.canvas.height=h;this.redraw();
      }
      this.leave();
    }
    apply(config,initial=false){
      this.s={...config};
      this.project.background=config.background;this.project.template=config.template;
      this.el.surface.classList.toggle("no-cursor",!config.cursor);
      this.el.surface.classList.toggle("low-stimulus",config.low);
      this.el.target.textContent={butterfly:"🦋",star:"★",ball:"●"}[config.targetShape];
      this.leave();this.setColor(config.color);
      if(initial){
        for(const [id,src] of Object.entries(this.project.assets))this.cacheStamp(id,src);
      }
      this.turnLog.settings.push({at:Math.round(this.runMs),values:{...this.s}});
      this.redraw();this.syncOverlays();
    }
    cacheStamp(id,src){
      if(this.images[id])return;
      const image=new Image();
      image.onload=()=>{if(!this.destroyed)this.redraw();};
      image.src=src;this.images[id]=image;
    }
    linkStamp(stamp){
      if(!stamp)return;
      const assetId=stamp.revision||stamp.id;
      if(!Object.hasOwn(this.project.assets,assetId))this.project.assets[assetId]=stamp.png;
      this.cacheStamp(assetId,this.project.assets[assetId]);
    }
    redraw(){Art.render(this.el.canvas,this.project,this.images);}
    syncOverlays(){
      this.el.target.hidden=!this.running||!this.targetMode;
      this.el.palette.hidden=!this.running||this.mode.id!=="color";
      this.el.dwell.hidden=true;
    }
    resume(){
      if(this.running || this.destroyed)return;
      if(this.inputMode==="camera"&&!this.hooks.cameraCanResume(this))return;
      prepareSound(this.s);
      this.running=true;this.lastTick=performance.now();
      this.leave();this.syncOverlays();this.hooks.state(this);
      this.raf=requestAnimationFrame(this.tick);
    }
    pause(){
      if(this.running)this.advance(performance.now());
      this.running=false;cancelAnimationFrame(this.raf);
      this.leave();this.syncOverlays();this.hooks.state(this);
    }
    advance(now){
      const dt=Math.max(0,Math.min(250,now-this.lastTick));
      this.lastTick=now;
      this.runMs+=dt;this.turnLog.runMs+=dt;
      if(this.raw && (now-this.raw.t<1000||(this.anchor&&!this.anchor.done)||
          (this.paletteHover&&this.selectedColor!==this.paletteHover.dataset.color))){
        this.activeMs+=dt;this.turnLog.activeMs+=dt;
      }
    }
    destroy(){
      if(this.running)this.pause();
      this.destroyed=true;this.camera?.destroy();this.observer.disconnect();
      this.el.surface.removeEventListener("pointermove",this.move);
      this.el.surface.removeEventListener("pointerleave",this.leave);
      this.el.surface.removeEventListener("pointercancel",this.leave);
    }
    changeTurn(config){
      if(this.running || this.turn+1>=this.participants.length)return false;
      this.turn++;this.groupAt=-Infinity;this.useTurn();
      this.project.participants=[...new Set([...this.project.participants,this.alias])];
      this.apply(config);
      this.hooks.state(this);return true;
    }
    leave(){
      this.raw=null;this.filtered=null;this.lastMark=null;this.lastColorRegion=null;
      this.anchor=null;this.targetRewarded=false;this.trackFrom=null;
      this.el.dwell.hidden=true;
      this.resetPalette();
    }
    resetPalette(){
      if(this.paletteHover)this.paletteHover.style.removeProperty("--hold");
      this.paletteHover=null;this.paletteSince=0;
    }
    setColor(hex){
      this.selectedColor=hex;
      for(const b of this.el.palette.querySelectorAll("button")){
        b.setAttribute("aria-pressed",String(b.dataset.color===hex));
      }
    }
    move(event){
      if(!this.running||this.inputMode!=="pointer"||event.pointerType==="touch")return;
      this.acceptPoint(event.clientX,event.clientY,event.target.closest(".gaze-color"));
    }
    cameraPoint(clientX,clientY){
      if(!this.running||this.inputMode!=="camera")return;
      const swatch=document.elementFromPoint(clientX,clientY)?.closest(".gaze-color");
      this.acceptPoint(clientX,clientY,swatch&&this.el.palette.contains(swatch)?swatch:null);
    }
    acceptPoint(clientX,clientY,swatch){
      const t=performance.now();
      if(swatch!==this.paletteHover){
        this.resetPalette();
        if(swatch){this.paletteHover=swatch;this.paletteSince=t;}
      }
      if(swatch){
        this.raw={t,palette:true};this.filtered=null;this.anchor=null;this.trackFrom=null;this.el.dwell.hidden=true;
        return;
      }
      const rect=this.el.canvas.getBoundingClientRect();
      const x=(clientX-rect.left)/rect.width*W;
      const y=(clientY-rect.top)/rect.height*H;
      if(!Number.isFinite(x+y)||x<0||x>W||y<0||y>H){this.leave();return;}
      if(this.raw?.x===x&&this.raw?.y===y){
        if(this.inputMode==="camera")this.raw.t=t;
        return;
      }
      this.raw={x,y,t,move:++this.moveNumber};
    }
    locateTarget(){
      const a=this.runMs*.001*(.13+this.s.speed*.018)*(this.s.low?.58:1);
      const pad=Math.min(138,this.s.targetSize*.55+36);
      const cy=this.mode.id==="color"?H*.43:H*.49;
      const rx=W/2-pad,ry=Math.max(55,cy-pad);
      let x=W/2,y=cy;
      switch(this.s.direction){
        case "horizontal":x+=Math.sin(a)*rx;break;
        case "vertical":y+=Math.sin(a)*ry;break;
        default:x+=Math.sin(a)*(this.s.direction==="reverse"?-1:1)*rx;y+=Math.cos(a)*ry*.88;
      }
      const pixels=Math.max(26,this.s.targetSize*this.scale);
      Object.assign(this.el.target.style,{left:this.offsetX+x*this.scale+"px",top:this.offsetY+y*this.scale+"px",width:pixels+"px",height:pixels+"px",fontSize:pixels*.52+"px"});
      return {x,y};
    }
    tick(now){
      if(!this.running)return;
      if(this.inputMode==="camera"&&this.raw&&now-this.raw.t>420)this.camera?.lose();
      this.advance(now);
      if(this.s.minutes>0 && this.runMs>=this.s.minutes*60000 &&
          (this.limitedAt===undefined || this.limitedAt!==this.s.minutes)){
        this.limitedAt=this.s.minutes;this.pause();this.hooks.limit();return;
      }
      const target=this.targetMode?this.locateTarget():null;
      if(this.paletteHover){
        const pct=clamp((now-this.paletteSince)/this.s.dwell,0,1);
        this.paletteHover.style.setProperty("--hold",pct*100+"%");
        if(pct===1 && this.selectedColor!==this.paletteHover.dataset.color){
          this.setColor(this.paletteHover.dataset.color);
          this.lastColorRegion=null;
          this.count.dwell++;this.turnLog.count.dwell++;
          this.hooks.color(this.paletteHover.dataset.name);
        }
      } else if(this.raw)this.process(now,target);
      this.raf=requestAnimationFrame(this.tick);
    }
    process(now,target){
      const raw=this.raw;
      const w=1-this.s.smoothing/108;
      const p=this.filtered?{x:this.filtered.x+(raw.x-this.filtered.x)*w,y:this.filtered.y+(raw.y-this.filtered.y)*w}:raw;
      this.filtered=p;
      if(now-this.lastSample>=100 && now-raw.t<180 && this.path.length<24000){
        this.path.push([Math.round(this.runMs),Math.round(p.x),Math.round(p.y),this.turnLog.order]);
        this.lastSample=now;
      }
      const response=this.s.response;
      const minimum=this.s.minTravel*(1.35-this.s.sensitivity*.0075);
      const ready=now-(this.lastReaction??-Infinity)>=this.s.interval;
      const moved=!this.lastMark||dist(p,this.lastMark)>=minimum;
      if(response==="dwell"){
        const radius=10+this.s.sensitivity*.54;
        const region=this.mode.id==="color"?Art.regionAt(p.x,p.y):null;
        if(this.mode.id==="color"&&!region){this.anchor=null;this.el.dwell.hidden=true;return;}
        if(!this.anchor||this.anchor.region!==region||dist(this.anchor,p)>radius){
          this.anchor={x:p.x,y:p.y,t:now,done:!moved,region};
        }
        const pct=clamp((now-this.anchor.t)/this.s.dwell,0,1);
        this.el.dwell.hidden=this.anchor.done;
        if(!this.anchor.done){
          Object.assign(this.el.dwell.style,{left:this.offsetX+this.anchor.x*this.scale+"px",top:this.offsetY+this.anchor.y*this.scale+"px"});
          this.el.dwell.style.setProperty("--progress",pct*100+"%");
          if(pct===1 && ready){this.reaction(p,now,null,response);this.anchor.done=true;}
        }
      } else if(response==="target"){
        if(now-raw.t>1800){this.targetRewarded=false;return;}
        const inside=dist(p,target)<=Math.max(13/this.scale,this.s.targetSize*.5)+this.s.sensitivity*.2;
        if(!inside){this.targetRewarded=false;this.trackFrom=null;}
        if(inside && !this.targetRewarded && ready){
          const scored=this.reaction(p,now,null,response);
          this.targetRewarded=true;
          if(!scored){
            this.lastReaction=now;
            this.count.target++;this.turnLog.count.target++;
          }
        }
      } else if(ready && moved && raw.move!==this.usedMove && (now-raw.t<220 || !this.lastMark)){
        const prior=response==="track"&&this.trackFrom&&now-this.lastReaction<650&&dist(p,this.trackFrom)<230
          ? [this.trackFrom.x,this.trackFrom.y]:null;
        if(this.reaction(p,now,prior,response)){this.trackFrom=p;this.usedMove=raw.move;}
      }
    }
    reaction(p,now,from,response){
      let kind=this.markingKind;
      const region=kind==="fill"?Art.regionAt(p.x,p.y):null;
      if(kind==="fill"&&(!region||this.lastColorRegion===region))return false;
      const activeStamp=kind==="stamp"?this.hooks.stamp(this.s.stamp,this.alias):null;
      if(kind==="stamp" && !activeStamp)kind="heart";
      if(kind==="stamp")this.linkStamp(activeStamp);
      const seed=Math.floor(Math.random()*4294967296);
      const color=kind==="fill"?this.selectedColor:this.s.randomColor&&!this.s.low
        ? Art.palette[seed%Art.palette.length][1]:this.s.color;
      const stamp=kind==="stamp"?activeStamp:null;
      const c={
        kind,x:p.x,y:p.y,color,from,region,seed,
        size:stamp?this.s.stampSize*stamp.scale/100:this.s.size,
        intensity:this.s.low?0:this.s.intensity/100,
        opacity:stamp?stamp.opacity/100:(this.s.low?.88:1),
        stamp:stamp?(stamp.revision||stamp.id):undefined,rotation:stamp?.random?seed%360:(stamp?.rotation||0)
      };
      if(response!=="track" || !from || now-this.groupAt>700){
        this.history.push({at:this.project.commands.length});
        if(this.history.length>120)this.history.shift();
        this.groupAt=now;
      }
      this.project.commands.push(c);
      if(kind==="fill"){this.lastColorRegion=region;this.redraw();}
      else {
        const canvas=this.el.canvas,g=canvas.getContext("2d");
        g.save();g.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);Art.mark(g,c,this.images);g.restore();
      }
      if(kind==="paint"&&c.intensity>.32&&now-(this.rippleAt??-Infinity)>460)this.ripple(c,now);
      this.lastReaction=now;this.lastMark=p;
      const zone=clamp(Math.floor(p.y/H*3),0,2)*3+clamp(Math.floor(p.x/W*3),0,2);
      for(const count of [this.count,this.turnLog.count]){
        count.marks++;count[response]++;count.zones[zone]++;
      }
      if(now-(this.lastSound??-Infinity)>220){sound(this.s);this.lastSound=now;}
      return true;
    }
    ripple(command,now){
      if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
      this.rippleAt=now;
      const pulse=document.createElement("span");pulse.className="paint-ripple";
      pulse.setAttribute("aria-hidden","true");
      Object.assign(pulse.style,{left:this.offsetX+command.x*this.scale+"px",top:this.offsetY+command.y*this.scale+"px"});
      pulse.style.setProperty("--ripple-size",command.size*this.scale*1.64+"px");
      pulse.style.setProperty("--ripple-color",command.color);
      this.el.surface.append(pulse);
      setTimeout(()=>pulse.remove(),480);
    }
    undo(){
      const previous=this.history.pop();
      if(!previous)return false;
      if(previous.commands)this.project.commands=previous.commands;
      else this.project.commands.length=previous.at;
      this.leave();this.redraw();return true;
    }
    clear(){
      if(!this.project.commands.length)return;
      this.history.push({commands:this.project.commands});
      if(this.history.length>120)this.history.shift();
      this.project.commands=[];this.leave();this.redraw();
    }
    snapshot(){
      const p=structuredClone(this.project);
      const used=new Set(p.commands.filter(c=>c.stamp).map(c=>c.stamp));
      p.assets=Object.fromEntries(Object.entries(p.assets).filter(([id])=>used.has(id)));
      return p;
    }
    log(){
      return {date:this.startedAt,endedAt:new Date().toISOString(),elapsed:performance.now()-this.startTime,
        mode:this.mode.id,input:this.inputMode,participants:this.records.map(r=>r.alias).filter(Boolean),runMs:this.runMs,
        activeMs:this.activeMs,count:this.count,path:this.path,turns:this.records};
    }
  }
  return {defaults,groups,labels,settingsFor,Session};
})();
