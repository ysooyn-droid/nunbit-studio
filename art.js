"use strict";

const Art = (() => {
  const W = 1200;
  const H = 675;
  const modes = [
    ["paint","물감이 팡팡","시선이 닿는 곳에 물감이 퍼져요.","#f5e4dc","#aa574a","point"],
    ["light","빛으로 그리기","시선이 지나간 자리에 빛이 이어져요.","#ece4f5","#71509c","track"],
    ["chase","나비를 따라 그리기","움직이는 목표를 따라 작품을 그려요.","#e9e3f0","#775290","target"],
    ["flower","나만의 꽃밭","시선이 머무는 자리마다 꽃이 피어요.","#e5eddf","#4d735d","dwell"],
    ["space","나만의 우주","별과 은하수를 흩뿌려 보세요.","#e5e4f5","#53558c","track"],
    ["color","내가 선택하는 색깔","색을 고르고 그림의 빈칸을 채워요.","#f4e9d0","#95652b","dwell"],
    ["stamp","나만의 도장 찍기","나의 물감 자국을 도장으로 찍어요.","#f3e2e7","#9b5367","dwell"],
    ["decorate","도안 꾸미기","그림 위에 도장과 물감을 더해요.","#e1eeeb","#44756e","point"],
    ["together","함께 그리기","한 사람씩 차례로 공동작품을 만들어요.","#f2e8d8","#92623b","track"]
  ].map(([id,name,desc,bg,hue,response]) => ({id,name,desc,bg,hue,response}));
  const templates = {
    tree:"나무", meadow:"꽃밭", balloon:"풍선", heart:"하트", sea:"바다", cosmos:"우주",
    spring:"봄", summer:"여름", autumn:"가을", winter:"겨울"
  };
  const palette = [
    ["장미","#df6684"],["살구","#ec9066"],["노랑","#f4cb67"],["초록","#6cb999"],
    ["하늘","#67a6d8"],["보라","#a487d5"],["흰색","#fff5dc"]
  ];
  const ell = (g,x,y,rx,ry,fill,stroke,width=3) => {
    g.beginPath();
    g.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    if (fill) { g.fillStyle=fill; g.fill(); }
    if (stroke) { g.strokeStyle=stroke; g.lineWidth=width; g.stroke(); }
  };
  function path(g,points,fill,stroke,width=3,close=false) {
    g.beginPath();
    points.forEach(([x,y], index) => index ? g.lineTo(x,y) : g.moveTo(x,y));
    if (close) g.closePath();
    if (fill) { g.fillStyle=fill; g.fill(); }
    if (stroke) {
      g.strokeStyle=stroke; g.lineWidth=width; g.lineJoin="round"; g.lineCap="round"; g.stroke();
    }
  }
  function star(g,x,y,r,color,count=4) {
    const pts = Array.from({length:count*2},(_,i) => {
      const a = Math.PI*i/count - Math.PI/2;
      const d = r*(i%2 ? .34 : 1);
      return [x+Math.cos(a)*d,y+Math.sin(a)*d];
    });
    path(g,pts,color,null,0,true);
  }
  function flower(g,x,y,r,color,center="#ffdd82",petals=7) {
    g.save();
    g.translate(x,y);
    for (let i=0;i<petals;i++) {
      g.rotate(Math.PI*2/petals);
      ell(g,0,r*.63,r*.28,r*.52,color);
    }
    ell(g,0,0,r*.31,r*.31,center);
    g.restore();
  }
  function heart(g,x,y,r,color,stroke) {
    g.save(); g.translate(x,y); g.scale(r,r);
    g.beginPath(); g.moveTo(0,1);
    g.bezierCurveTo(-.3,.72,-1.13,.15,-1.12,-.41);
    g.bezierCurveTo(-1.11,-1.12,-.32,-1.34,0,-.62);
    g.bezierCurveTo(.32,-1.34,1.11,-1.12,1.12,-.41);
    g.bezierCurveTo(1.13,.15,.3,.72,0,1);
    g.closePath();
    if (color) {g.fillStyle=color;g.fill();}
    if (stroke) {g.strokeStyle=stroke;g.lineWidth=.035;g.stroke();}
    g.restore();
  }
  function butterfly(g,x,y,r,fill) {
    g.save();g.translate(x,y);
    for (const side of [-1,1]) {
      g.save();g.scale(side,1);g.rotate(-.43);
      ell(g,r*.57,-r*.24,r*.46,r*.61,fill);
      ell(g,r*.44,r*.37,r*.32,r*.41,fill);
      g.restore();
    }
    ell(g,0,0,r*.095,r*.51,"#51425f");
    g.restore();
  }
  function random(seed) {
    let n=seed>>>0;
    return () => {
      n = (Math.imul(1664525,n) + 1013904223) >>>0;
      return n/4294967296;
    };
  }
  const regions = (() => {
    const items = [];
    const add = (id,x,y,rx,ry) => items.push({id,x,y,rx,ry});
    for(let i=0;i<7;i++){
      const a=i*2*Math.PI/7;
      add("petal"+i,600+Math.sin(a)*128,306-Math.cos(a)*128,64,58);
    }
    add("center",600,306,59,59);
    add("leaf1",460,508,73,36);add("leaf2",739,535,73,36);
    return items;
  })();
  const regionAt = (x,y) => regions.find(r => ((x-r.x)/r.rx)**2+((y-r.y)/r.ry)**2<=1)?.id;
  function coloring(g,fills) {
    const border="#62526b";
    path(g,[[599,333],[604,597]],null,border,9);
    path(g,[[604,545],[497,509]],null,border,6);
    path(g,[[605,566],[706,535]],null,border,6);
    for(const r of regions) ell(g,r.x,r.y,r.rx,r.ry,fills[r.id]||"#fff9ee",border,5);
  }
  function outline(g,name) {
    const line="#685e7b";
    const pale="#faf5f94f";
    const sun = () => ell(g,935,142,56,56,"#fff4c27d",line,4);
    const hill = () => {for(let i=0;i<2;i++){
      g.beginPath(); g.moveTo(88,562+i*30);g.quadraticCurveTo(460,453+i*41,1104,550+i*32);
      g.strokeStyle=line;g.lineWidth=4;g.stroke();
    }};
    const plant = (x,y,r) => {
      path(g,[[x,y],[x-7,y+119],[x+4,y+160]],null,line,5);
      path(g,[[x-7,y+116],[x-49,y+82]],null,line,4);
      flower(g,x,y,r,"#eadbee","#fff3b6");
    };
    const cloud = (x,y) => {
      ell(g,x,y,85,28,"#fffdfee6");
      ell(g,x-26,y-18,38,36,"#fffdfee6");
      ell(g,x+22,y-16,41,41,"#fffdfee6");
    };
    const wave = (y) => {
      g.beginPath();g.moveTo(88,y);
      for(let x=88;x<1092;x+=125) g.quadraticCurveTo(x+62,y-34+((x-88)/125%2)*68,x+125,y);
      g.strokeStyle=line;g.lineWidth=5;g.stroke();
    };
    switch(name){
      case "tree":
      case "autumn":
        sun();hill();
        path(g,[[535,555],[555,350],[446,264],[465,242],[566,305],[581,212],[617,214],[622,313],[740,246],[758,273],[642,368],[674,555]],pale,line,6,true);
        [[438,227],[532,179],[624,154],[726,180],[799,241]].forEach(([x,y],i)=>ell(g,x,y,95,70,name==="autumn" ? ["#f3d6af","#ebbea7","#f4dca6"][i%3] : "#dcead1",line,4));
        break;
      case "meadow":
      case "spring":
        sun();hill();
        [260,467,667,876].forEach((x,i)=>plant(x,315+(i%2)*55,41+i*3));
        if(name==="spring") {butterfly(g,356,164,39,"#dfb7d1");cloud(770,139);}
        break;
      case "balloon":
        [320,505,683,865].forEach((x,i)=>{
          const y=218+i%2*71;
          path(g,[[x,y+107],[x-17,y+165],[x+16,y+239],[x+8,565]],null,line,4);
          ell(g,x,y,75,96,["#eac4ce","#f1e1b0","#d2eadb","#dbc9ee"][i],line,5);
        });
        break;
      case "heart":
        heart(g,600,328,195,"#f9dce558",line);
        heart(g,275,429,65,"#fbdee88c",line);
        heart(g,932,245,65,"#fbdee88c",line);
        break;
      case "sea":
      case "summer":
        sun();cloud(337,153);
        for(const y of [310,372,438,501,569])wave(y);
        if(name==="summer") path(g,[[318,373],[500,373],[468,413],[354,413]],"#f1c6a6",line,4,true);
        else [[436,481],[815,529]].forEach(([x,y])=>{
          ell(g,x,y,47,24,"#e6dadf",line,4);
          path(g,[[x+40,y],[x+75,y-25],[x+75,y+25]],"#e6dadf",line,4,true);
        });
        break;
      case "cosmos":
        ell(g,530,348,151,143,"#e6d8ee",line,5);
        g.save();g.translate(530,348);g.rotate(-.31);ell(g,0,0,221,34,null,line,5);g.restore();
        [[230,233,35],[827,189,48],[912,447,39],[346,532,27]].forEach(([x,y,r])=>star(g,x,y,r,"#ad92c2"));
        break;
      case "winter":
        hill();cloud(256,149);cloud(905,128);
        [[432,378],[764,403]].forEach(([x,y])=>{
          ell(g,x,y+76,87,82,"#fcfbf6",line,4);ell(g,x,y-39,60,60,"#fcfbf6",line,4);
          ell(g,x-18,y-46,4,4,line);ell(g,x+18,y-46,4,4,line);
          path(g,[[x,y-38],[x+26,y-31],[x,y-25]],"#d99171");
        });
        [[228,253],[615,218],[961,267]].forEach(([x,y])=>star(g,x,y,24,"#a7b7d1"));
        break;
    }
  }
  function base(g,project) {
    g.clearRect(0,0,W,H);
    g.fillStyle=project.background; g.fillRect(0,0,W,H);
    if(project.mode==="color"){
      const fills={};
      for(const c of project.commands) if(c.kind==="fill") fills[c.region]=c.color;
      coloring(g,fills);
    }
    if(project.mode==="decorate")outline(g,project.template);
  }
  function mark(g,c,stamps) {
    const {x,y,color,size,opacity=1}=c;
    const rnd=random(c.seed);
    g.save();g.globalAlpha=opacity;
    switch(c.kind){
      case "paint":
        ell(g,x,y,size*.63,size*.57,color);
        if(c.intensity){
          for(let i=0;i<Math.round(5*c.intensity);i++){
            const a=rnd()*Math.PI*2,d=(.36+rnd()*.77)*size;
            const r=size*(.07+rnd()*.2);
            ell(g,x+Math.sin(a)*d,y+Math.cos(a)*d,r,r*(.8+rnd()*.4),color);
          }
        }
        break;
      case "light":
        if(c.intensity>.4){g.shadowColor=color;g.shadowBlur=size*c.intensity*.62;}
        if(c.from)path(g,[c.from,[x,y]],null,color,size*.54);
        else ell(g,x,y,size*.29,size*.29,color);
        break;
      case "flower":
        flower(g,x,y,size*.79,color, "#f5d97e",5+Math.floor(rnd()*4));
        break;
      case "space":
        if(c.from && c.intensity>.5){
          g.globalAlpha=opacity*.35;path(g,[c.from,[x,y]],null,color,size*.3);g.globalAlpha=opacity;
        }
        star(g,x,y,size*.51,color,4);
        for(let i=0;i<Math.round(c.intensity*5);i++){
          ell(g,x+(rnd()-.5)*size*2.8,y+(rnd()-.5)*size*2.8,size*.07,size*.07,color);
        }
        break;
      case "target":
        star(g,x,y,size*.6,color,5);
        if(c.from && c.intensity>.5)path(g,[c.from,[x,y]],null,color,size*.12);
        break;
      case "stamp": {
        const image=stamps[c.stamp];
        if(!image?.complete || !image.naturalWidth) {heart(g,x,y,size*.42,color);break;}
        const scale=size/Math.max(image.width,image.height);
        g.translate(x,y);g.rotate(c.rotation*Math.PI/180);
        g.drawImage(image,-image.width*scale/2,-image.height*scale/2,image.width*scale,image.height*scale);
        break;
      }
      case "heart":
        heart(g,x,y,size*.5,color);
        break;
    }
    g.restore();
  }
  function render(canvas,project,images){
    const g=canvas.getContext("2d");
    g.save();g.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);
    base(g,project);
    for(const c of project.commands) if(c.kind!=="fill")mark(g,c,images);
    g.restore();
  }
  function cover(canvas,mode){
    const g=canvas.getContext("2d");
    g.scale(canvas.width/100,canvas.height/92);
    g.fillStyle=mode.bg;g.fillRect(0,0,100,92);
    const rnd=random(63+mode.id.length);
    for(let i=0;i<600;i++){
      g.fillStyle=i%2?"#65445e0c":"#ffffff48";
      g.fillRect(rnd()*100,rnd()*92,.7,.65);
    }
    switch(mode.id){
      case "paint":
        mark(g,{kind:"paint",x:58,y:47,size:27,color:"#ce7b71",intensity:1.2,seed:774},{});
        mark(g,{kind:"paint",x:35,y:41,size:19,color:"#eba17a",intensity:1.4,seed:169},{});
        ell(g,72,26,4,4,"#a14d63");ell(g,31,63,4,4,"#8b649a");
        break;
      case "light":
        g.beginPath();g.moveTo(9,70);g.bezierCurveTo(45,77,26,14,58,34);g.bezierCurveTo(71,40,67,55,97,22);
        g.strokeStyle="#a882d0";g.lineWidth=9;g.lineCap="round";g.stroke();
        g.strokeStyle="#fdf5ff";g.lineWidth=2;g.stroke();
        star(g,19,31,8,"#8a68b9");star(g,74,64,11,"#a787cb");
        break;
      case "chase":
        butterfly(g,54,44,28,"#a785bc");star(g,17,25,6,"#b3808c");star(g,85,65,6,"#9a75aa");
        break;
      case "flower":
        [[32,48,18,"#c183a0"],[59,36,21,"#a581c4"],[75,59,12,"#d9986b"]].forEach(([x,y,s,col])=>{
          path(g,[[x,y],[x-5,78]],null,"#719575",3);flower(g,x,y,s,col,"#f5d579",6);
        });
        break;
      case "space":
        ell(g,50,48,39,31,"#686995");star(g,50,47,24,"#fff0c0");star(g,76,30,8,"#f8d3e9");star(g,29,59,7,"#ead2ff");
        break;
      case "color":
        ell(g,50,46,31,28,"#fff4d8","#a28655",2);
        [[38,34,"#cf7a79"],[57,30,"#e0a66d"],[69,42,"#91b8a2"],[60,59,"#a582c0"],[39,58,"#87abc4"]].forEach(([x,y,c])=>ell(g,x,y,6,6,c));
        ell(g,51,44,5,7,mode.bg);
        break;
      case "stamp":
        heart(g,50,51,26,"#bb718a");star(g,78,23,8,"#b483a0");ell(g,28,66,4,4,"#cd8f9c");
        break;
      case "decorate":
        path(g,[[12,68],[40,53],[62,66],[103,47]],null,"#80a399",3);
        path(g,[[30,62],[30,37],[40,26],[52,41],[52,60]],"#94b4a0","#668978",2,true);flower(g,75,43,19,"#c486a2");
        break;
      case "together":
        ell(g,38,44,23,24,"#d49380");ell(g,61,49,24,24,"#a585b8");
        ell(g,50,47,13,16,"#9b729e");star(g,50,47,12,"#fff0cd");
        break;
    }
  }
  return {W,H,modes,templates,palette,regionAt,render,mark,cover,random};
})();
