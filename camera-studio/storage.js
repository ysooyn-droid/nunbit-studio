"use strict";

const LocalData = (() => {
  const keys=["profiles","stamps","works","logs"];
  const dbName="nunbit-studio-camera-test";
  const png=value=>typeof value==="string" && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(value);
  const id=()=>globalThis.crypto?.randomUUID?.()||"local-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
  const hex=value=>typeof value==="string"&&/^#[0-9a-f]{6}$/i.test(value);
  const isObject=o=>o!==null&&typeof o==="object"&&!Array.isArray(o);
  const validId=value=>typeof value==="string"&&/^[a-zA-Z0-9-]{1,129}$/.test(value);
  const validKeys=new Set(Art.modes.map(mode=>mode.id));
  const fieldSpec=Studio.groups.flatMap(([,fields])=>fields);
  function safeSettings(candidate) {
    if(!isObject(candidate))return {};
    const result={};
    for(const [key,,type,a,b] of fieldSpec){
      const value=candidate[key];
      if(type==="select"&&Object.hasOwn(a,value))result[key]=value;
      if((type==="number"||type==="range")&&Number.isFinite(value)&&value>=a&&value<=b)result[key]=value;
      if(type==="checkbox"&&typeof value==="boolean")result[key]=value;
      if(type==="color"&&hex(value))result[key]=value;
    }
    if(Object.hasOwn(Art.templates,candidate.template))result.template=candidate.template;
    if(["paint","stamp","light","flower","space"].includes(candidate.tool))result.tool=candidate.tool;
    if(typeof candidate.stamp==="string"&&candidate.stamp.length<130)result.stamp=candidate.stamp;
    if(["pointer","camera"].includes(candidate.inputMode))result.inputMode=candidate.inputMode;
    return result;
  }
  function projectValid(p){
    if(!isObject(p)||!validKeys.has(p.mode)||!hex(p.background)||!Object.hasOwn(Art.templates,p.template)||
      !Array.isArray(p.participants)||!p.participants.every(a=>typeof a==="string")||
      !isObject(p.assets)||!Object.entries(p.assets).every(([id,value])=>validId(id)&&png(value))||!Array.isArray(p.commands))return false;
    return p.commands.every(c=>isObject(c)&&["paint","stamp","light","flower","space","heart","target","fill"].includes(c.kind)&&
      [c.x,c.y,c.size,c.seed,c.intensity,c.opacity,c.rotation].every(Number.isFinite)&&c.size>0&&c.size<=1500&&
      hex(c.color)&&(!c.from||(Array.isArray(c.from)&&c.from.length===2&&c.from.every(Number.isFinite)))&&
      (c.kind!=="stamp"||typeof c.stamp==="string")&&(c.kind!=="fill"||/^(petal[0-6]|leaf[12]|center)$/.test(c.region)));
  }
  const validDate=s=>typeof s==="string"&&Number.isFinite(Date.parse(s));
  const validCount=c=>isObject(c)&&[c.marks,c.target,c.dwell,c.point,c.track].every(Number.isFinite)&&
    Array.isArray(c.zones)&&c.zones.length===9&&c.zones.every(Number.isFinite);
  const validLog=l=>isObject(l)&&validId(l.id)&&validDate(l.date)&&validKeys.has(l.mode)&&[l.elapsed,l.runMs,l.activeMs].every(Number.isFinite)&&validCount(l.count)&&
      Array.isArray(l.participants)&&l.participants.every(a=>typeof a==="string")&&
      Array.isArray(l.path)&&l.path.every(p=>Array.isArray(p)&&p.length===4&&p.every(Number.isFinite))&&
      Array.isArray(l.turns)&&l.turns.every(t=>isObject(t)&&typeof t.alias==="string"&&Number.isFinite(t.order)&&
        [t.runMs,t.activeMs].every(Number.isFinite)&&validCount(t.count)&&Array.isArray(t.settings)&&
        t.settings.every(s=>isObject(s)&&Number.isFinite(s.at)&&isObject(s.values)))&&
      (!l.notes||isObject(l.notes));
  function validate(raw){
    if(!isObject(raw)||raw.format!=="nunbit-studio"||raw.version!==1||!isObject(raw.data))throw new Error("눈빛공방 백업 파일을 선택해 주세요.");
    const data=raw.data;
    if(!keys.every(key=>Array.isArray(data[key])&&data[key].every(item=>isObject(item)&&validId(item.id))))throw new Error("백업 항목 형식이 올바르지 않습니다.");
    const profiles=data.profiles.map(p=>({...p,settings:safeSettings(p.settings)}));
    if(!profiles.every(p=>typeof p.alias==="string"&&p.alias.trim()===p.alias&&p.alias.length>0&&p.alias.length<=40))throw new Error("이용인별 설정 형식이 올바르지 않습니다.");
    if(!data.stamps.every(s=>typeof s.name==="string"&&typeof s.owner==="string"&&png(s.png)&&(!s.base||png(s.base))&&(!s.cameraOriginal||png(s.cameraOriginal))&&(!s.revision||validId(s.revision))&&
      Number.isFinite(s.scale)&&s.scale>=25&&s.scale<=250&&Number.isFinite(s.opacity)&&s.opacity>=0&&s.opacity<=100&&
      Number.isFinite(s.rotation)&&s.rotation>=-180&&s.rotation<=180&&typeof s.random==="boolean"))throw new Error("도장 형식이 올바르지 않습니다.");
    if(!data.works.every(w=>typeof w.title==="string"&&validDate(w.date)&&typeof w.owner==="string"&&png(w.preview)&&projectValid(w.project)))throw new Error("작품 형식이 올바르지 않습니다.");
    if(!data.logs.every(validLog))throw new Error("활동 기록 형식이 올바르지 않습니다.");
    return {...data,profiles};
  }
  function open(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open(dbName,1);
      req.onupgradeneeded=()=>{for(const key of keys)req.result.createObjectStore(key,{keyPath:"id"});};
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(new Error("다른 눈빛공방 탭을 닫고 새로고침해 주세요."));
    });
  }
  class Store {
    constructor(){this.data=Object.fromEntries(keys.map(k=>[k,[]]));this.ready=this.load();this.pending=Promise.resolve();}
    async load(){
      this.db=await open();
      const tx=this.db.transaction(keys,"readonly");
      await Promise.all(keys.map(key=>new Promise((resolve,reject)=>{
        const req=tx.objectStore(key).getAll();
        req.onsuccess=()=>{this.data[key]=req.result;resolve();};
        req.onerror=()=>reject(req.error);
      })));
    }
    write(changes){
      const next=this.pending.then(async ()=>{
        await this.ready;
        await new Promise((resolve,reject)=>{
          const tx=this.db.transaction([...new Set(changes.map(c=>c.key))],"readwrite");
          tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||new Error("저장할 수 없습니다."));
          try{
            for(const {key,value,remove} of changes){
              const store=tx.objectStore(key);
              if(remove)store.delete(remove);else store.put(value);
            }
          }catch(error){tx.abort();reject(error);}
        });
        for(const {key,value,remove} of changes){
          const list=this.data[key];
          const at=list.findIndex(x=>x.id===(remove||value.id));
          if(remove){if(at>=0)list.splice(at,1);}
          else if(at<0)list.push(value);
          else list[at]=value;
        }
      });
      this.pending=next.catch(()=>{});
      return next;
    }
    put(key,value){return this.write([{key,value}]);}
    remove(key,remove){return this.write([{key,remove}]);}
    async backup(){
      await this.ready;await this.pending;
      return new Promise((resolve,reject)=>{
        const tx=this.db.transaction(keys,"readonly");
        const data={};
        for(const key of keys){
          const request=tx.objectStore(key).getAll();
          request.onsuccess=()=>{data[key]=request.result;};
        }
        tx.oncomplete=()=>resolve({format:"nunbit-studio",version:1,data});
        tx.onabort=()=>reject(tx.error||new Error("백업을 읽을 수 없습니다."));
      });
    }
    async restore(raw){
      const data=validate(raw);
      const changes=keys.flatMap(key=>data[key].map(value=>({key,value})));
      if(changes.length)await this.write(changes);
      return changes.length;
    }
  }
  return {Store,id,safeSettings,validate};
})();
