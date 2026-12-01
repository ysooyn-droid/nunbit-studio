const EYES = {
  right: {corners:[33,133], top:[160,159,158], bottom:[144,145,153], iris:468, ring:[469,470,471,472]},
  left: {corners:[362,263], top:[385,386,387], bottom:[380,374,373], iris:473, ring:[474,475,476,477]}
};
export const clamp = (x,low,high) => Math.min(high,Math.max(low,x));
const pointOK = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const mean = values => values.reduce((sum,n)=>sum+n,0)/Math.max(1,values.length);
export const median = values => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a,b)=>a-b);
  const middle = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
};
const middle = (a,b) => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const midpoint = points => ({x:mean(points.map(p=>p.x)),y:mean(points.map(p=>p.y))});
const vector = (a,b) => [b.x-a.x,b.y-a.y];
const mag = v => Math.hypot(...v);
const dot = (a,b) => a.reduce((sum,n,i)=>sum+n*b[i],0);
const rad = (x,y) => Math.atan2(x,y);
export const HEAD_SCALES = [.14,.13,.34,.30,.30,.30];

function eyeShape(eye,lm,width,height){
  const ids = [...eye.corners,...eye.top,...eye.bottom,eye.iris,...eye.ring];
  if (!ids.every(i=>pointOK(lm[i])))return null;
  const pixel = i => ({x:lm[i].x*width,y:lm[i].y*height});
  const [a,b] = eye.corners.map(pixel);
  const ab = vector(a,b);
  const w = mag(ab);
  if(w<5)return null;
  const horizontal = ab.map(n=>n/w), vertical = [-horizontal[1],horizontal[0]];
  const center = middle(a,b), iris = pixel(eye.iris);
  const upper = eye.top.map(pixel),lower = eye.bottom.map(pixel), lidMid = middle(midpoint(upper),midpoint(lower));
  const gap = dot(vector(midpoint(upper),midpoint(lower)),vertical);
  const ring = eye.ring.map(pixel);
  const radius = median(ring.map(p=>mag(vector(iris,p))));
  const u = dot(vector(center,iris),horizontal)/w;
  const v = dot(vector(center,iris),vertical)/w;
  const within = dot(vector(lidMid,iris),vertical);
  const insideFrame = iris.x>radius && iris.x<width-radius && iris.y>radius && iris.y<height-radius;
  const irisOK = radius>=1.15 && radius/w<.44 && Math.abs(u)<.49 && insideFrame;
  const open = gap/w>=.105 && gap>=1.9;
  const valid = irisOK && open && Math.abs(within)<=gap*.76+1;
  return {valid, irisOK, open, u, v, radius, aperture:gap/w, iris, ring, outline:[a,...upper,b,...lower.slice().reverse()]};
}
function rotation(matrix){
  const data=matrix?.data;
  if (!data||data.length!==16||!Array.from(data).every(Number.isFinite))return null;
  const columnMajor=Math.hypot(data[12],data[13],data[14])>Math.hypot(data[3],data[7],data[11])+1;
  const m=(r,c)=>data[columnMajor ? c*4+r : r*4+c];
  const scale=Math.hypot(m(0,0),m(0,1),m(0,2));
  if(scale<.001)return null;
  return [rad(m(0,2),m(2,2)),Math.asin(clamp(-m(1,2)/scale,-1,1)),rad(m(1,0),m(1,1))];
}
function headPose(lm,width,height,matrix){
  const ids=[33,133,362,263,1,10,152];
  if(!ids.every(i=>pointOK(lm[i])))return null;
  const px=i=>({x:lm[i].x*width,y:lm[i].y*height});
  const outer = [px(33),px(263)], eyes = middle(...outer);
  const across = vector(...outer), distance = mag(across);
  if(distance<14)return null;
  const e = across.map(n=>n/distance), vertical=[-e[1],e[0]];
  const nose = vector(eyes,px(1));
  const fallback = [
    dot(nose,e)/distance*2.6,
    dot(nose,vertical)/Math.max(1,mag(vector(px(10),px(152))))*3.7-.62,
    Math.atan2(e[1],e[0])
  ];
  const [yaw,pitch,roll]=rotation(matrix)||fallback;
  return [eyes.x/width,eyes.y/height,yaw,pitch,roll,Math.log(distance/width)];
}
const normal = (p,w,h) => [p.x/w,p.y/h];

function darkCenter(eye,readPixels,width,height){
  if(!readPixels || !eye.valid || eye.radius<1.8)return null;
  const {iris,radius} = eye;
  const r=radius*.80,x0=clamp(Math.floor(iris.x-r),0,width-1),y0=clamp(Math.floor(iris.y-r),0,height-1);
  const sw=Math.min(width-x0,Math.ceil(2*r)+2),sh=Math.min(height-y0,Math.ceil(2*r)+2);
  const rgba=readPixels(x0,y0,sw,sh);
  if(!rgba)return null;
  const pool=[];
  for(let y=0;y<sh;y++){
    for(let x=0;x<sw;x++){
      const px=x0+x+.5,py=y0+y+.5;
      const radial=((px-iris.x)**2+(py-iris.y)**2)/(r*r);
      if(radial>1)continue;
      const i=(y*sw+x)*4;
      const gray=.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2];
      pool.push({px,py,gray,radial});
    }
  }
  if(pool.length<8)return null;
  const sorted=pool.map(p=>p.gray).sort((a,b)=>a-b);
  const low=sorted[Math.floor(sorted.length*.16)],high=sorted[Math.floor(sorted.length*.74)];
  if(high-low<12)return null;
  let sumX=0,sumY=0,mass=0;
  for(const p of pool){
    const weight=(1-p.radial*.58)*clamp((high-p.gray)/(high-low),0,1)**2;
    sumX+=p.px*weight;sumY+=p.py*weight;mass+=weight;
  }
  if(mass<1.4)return null;
  return [sumX/mass/width,sumY/mass/height];
}

export function analyze(result,width,height,readPixels) {
  const lm=result.faceLandmarks?.[0];
  if(!lm?.length)return {face:false};
  const pose=headPose(lm,width,height,result.facialTransformationMatrixes?.[0]);
  const eyes=Object.fromEntries(Object.entries(EYES).map(([side,spec])=>{
    const e=eyeShape(spec,lm,width,height);
    if(!e)return [side,{valid:false,irisOK:false,open:false}];
    return [side,{
      valid:e.valid,irisOK:e.irisOK,open:e.open,aperture:e.aperture,
      feature:[e.u,e.v],iris:normal(e.iris,width,height),ring:e.ring.map(p=>normal(p,width,height)),
      outline:e.outline.map(p=>normal(p,width,height)),pupil:darkCenter(e,readPixels,width,height)
    }];
  }));
  const valid=Boolean(pose && eyes.left.valid && eyes.right.valid);
  const eye=valid ? [mean([eyes.left.feature[0],eyes.right.feature[0]]),mean([eyes.left.feature[1],eyes.right.feature[1]])] : null;
  const facePath=[10,338,297,332,284,251,389,356,454,361,288,397,379,378,400,377,152,148,176,149,150,136,172,58,132,234,127,162,21,54,103,67,109]
    .filter(i=>pointOK(lm[i])).map(i=>[lm[i].x,lm[i].y]);
  return {face:true,eyes,pose,eye,valid,facePath,nose:pointOK(lm[1])?[lm[1].x,lm[1].y]:null};
}

function solve(a,b){
  const rows=a.map((r,i)=>[...r,b[i]]);
  for(let i=0;i<rows.length;i++){
    let pivot=i;
    for(let j=i+1;j<rows.length;j++)if(Math.abs(rows[j][i])>Math.abs(rows[pivot][i]))pivot=j;
    if(Math.abs(rows[pivot][i])<1e-9)return null;
    [rows[i],rows[pivot]]=[rows[pivot],rows[i]];
    const d=rows[i][i];
    rows[i]=rows[i].map(v=>v/d);
    for(let j=0;j<rows.length;j++){
      if(j===i)continue;
      const f=rows[j][i];
      rows[j]=rows[j].map((v,k)=>v-f*rows[i][k]);
    }
  }
  return rows.map(row=>row.at(-1));
}
function ridge(x,y,lambda,intercept){
  const d=x[0].length;
  const gram=Array.from({length:d},(_,i)=>Array.from({length:d},(_,j)=>
    mean(x.map(r=>r[i]*r[j]))+(i===j&&(!intercept||i>0)?lambda:0)));
  return y[0].map((_,j)=>solve(gram,Array.from({length:d},(_,i)=>mean(x.map((r,k)=>r[i]*y[k][j])))));
}
export function poseDistance(p,q){
  return Math.max(...p.map((v,i)=>Math.abs(v-q[i])/HEAD_SCALES[i]));
}
function poseVector(p,reference){return p.map((n,i)=>(n-reference[i])/HEAD_SCALES[i]);}
function medVector(vectors){return vectors[0].map((_,i)=>median(vectors.map(v=>v[i])));}
export function summarize(samples){
  if(samples.length<5)return null;
  const eye=medVector(samples.map(s=>s.eye)),pose=medVector(samples.map(s=>s.pose));
  const eyeNoise=median(samples.map(s=>mag(s.eye.map((v,i)=>v-eye[i]))));
  const headNoise=median(samples.map(s=>poseDistance(s.pose,pose)));
  const stable=samples.filter(s=>mag(s.eye.map((v,i)=>v-eye[i]))<=Math.max(.012,eyeNoise*2.7) &&
    poseDistance(s.pose,pose)<=Math.max(.20,headNoise*2.5));
  if(stable.length<5 || eyeNoise>.024 || headNoise>.42)return null;
  return {eye:medVector(stable.map(s=>s.eye)),pose:medVector(stable.map(s=>s.pose)),count:stable.length};
}
function affine(samples){
  const center=medVector(samples.map(s=>s.eye));
  const scaling=[0,1].map(i=>Math.max(.011,Math.sqrt(mean(samples.map(s=>(s.eye[i]-center[i])**2)))));
  const x=samples.map(s=>[1,...s.eye.map((v,i)=>(v-center[i])/scaling[i])]);
  const coeff=ridge(x,samples.map(s=>s.target),.014,true);
  return coeff.every(Boolean)?{center,scaling,coeff}:null;
}
function project(fit,eye){
  const z=[1,...eye.map((v,i)=>(v-fit.center[i])/fit.scaling[i])];
  return fit.coeff.map(c=>dot(c,z));
}
export function fitGaze(samples) {
  if(![5,9].includes(samples.length))throw new Error("보정점을 더 수집해 주세요.");
  const span=[0,1].map(i=>Math.max(...samples.map(s=>s.eye[i]))-Math.min(...samples.map(s=>s.eye[i])));
  if(span[0]<.022 || span[1]<.017){
    throw new Error("가로 또는 세로 눈 움직임 차이가 작습니다. 태블릿을 고정하고 점이 바뀔 때 눈으로 따라가며 다시 보정해 주세요.");
  }
  const fit=affine(samples);
  if(!fit)throw new Error("보정점을 계산할 수 없습니다. 조명과 카메라 위치를 확인해 주세요.");
  const errors=samples.map((s,i)=>{
    const heldOut=affine(samples.filter((_,j)=>i!==j));
    if(!heldOut)return 1;
    return mag(project(heldOut,s.eye).map((n,j)=>n-s.target[j]));
  });
  const check=median(errors);
  if(check>.31 || Math.max(...errors)>.69){
    throw new Error("보정점들의 위치 관계가 불안정합니다. 머리를 고정하고 각 점을 충분히 본 뒤 다시 시도해 주세요.");
  }
  return {fit,centerEye:samples[0].eye,reference:samples[0].pose,check,
    headAllowance:clamp(Math.max(...samples.map(s=>poseDistance(s.pose,samples[0].pose)))+.3,.78,1.24),compensation:null};
}
export function fitHead(samples,reference){
  if(samples.length<18)throw new Error("머리 보정에 필요한 유효 표본이 부족합니다.");
  const rows=samples.map(s=>[1,...poseVector(s.pose,reference)]);
  const spread=Math.max(...[1,2,3,4].map(i=>Math.max(...rows.map(r=>r[i]))-Math.min(...rows.map(r=>r[i]))));
  if(spread<.65)throw new Error("머리 움직임이 너무 작습니다. 중앙점을 보며 머리를 천천히 좌우·상하로 움직여 주세요.");
  const coeff=ridge(rows,samples.map(s=>s.eye),.11,true);
  if(!coeff.every(Boolean))throw new Error("머리 보정 값을 계산할 수 없습니다.");
  const extent=clamp(Math.max(...samples.map(s=>poseDistance(s.pose,reference)))+.2,.85,1.45);
  return {coeff,extent};
}
export function estimate(cal,frame){
  if(!frame.valid)return {reason:"양쪽 눈을 다시 카메라에 보여 주세요."};
  const distance=poseDistance(frame.pose,cal.reference);
  if(distance>Math.max(cal.headAllowance,cal.compensation?.extent || 0)){
    return {reason:"보정할 때의 머리 위치로 돌아와 주세요."};
  }
  let eye=frame.eye;
  if(cal.compensation){
    const delta=poseVector(frame.pose,cal.reference);
    eye=eye.map((v,i)=>v-dot(cal.compensation.coeff[i].slice(1),delta));
  }
  const pos=project(cal.fit,eye);
  if(!pos.every(Number.isFinite)||pos.some(n=>n<-.16||n>1.16)){
    return {reason:"추정 시선이 보정 범위를 벗어났어요."};
  }
  return {pos:pos.map(n=>clamp(n,0,1)),eye};
}
export function movement(before,after){
  if(!before?.pose || !after.pose)return null;
  const head=poseDistance(before.pose,after.pose);
  const eye=before.eye&&after.eye?mag(after.eye.map((v,i)=>v-before.eye[i]))/.055:null;
  return {head,eye,kind:eye===null?"눈 신호 없음":eye>.22&&head>.22?"머리와 눈이 함께 움직임":
    eye>.22?"눈 움직임 우세":head>.22?"머리 움직임 우세":"비교적 안정"};
}
export function direction(value,reference){
  if(!value||!reference)return "—";
  const dx=value[0]-reference[0],dy=value[1]-reference[1];
  if(Math.abs(dx)<.014&&Math.abs(dy)<.012)return "가운데 근처";
  const horizontal=Math.abs(dx)>.014?(dx>0?"왼쪽":"오른쪽"):"";
  const vertical=Math.abs(dy)>.012?(dy>0?"아래":"위"):"";
  return [vertical,horizontal].filter(Boolean).join(" · ");
}
