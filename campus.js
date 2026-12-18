// The panorama uses archived map coordinates. Local pair geometry is transformed
// only by the three solver poses recorded in the replay, never by the overview.
const Campus=(()=>{
const $=id=>document.getElementById(id), colors=['#0071e3','#d6560a','#008563','#8b48d5'];
const clock=t=>[Math.floor(t/60),Math.floor(t%60)].map(v=>String(v).padStart(2,'0')).join(':');
let pending;
async function decode(){
 const res=await fetch('campus.bin');
 if(!res.ok)throw Error('校园数据暂时无法读取');
 const buffer=await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 const size=new DataView(buffer).getUint32(0,true);
 const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,size)));
 const raw=new DataView(buffer,4+size);
 let cursor=0;
 data.tracks.forEach(track=>track.forEach(frame=>{
   const pts=new Float32Array(frame[4]*3);
   for(let i=0;i<pts.length;i++,cursor+=2)pts[i]=raw.getInt16(cursor,true)*.01+frame[i%3+1];
   frame.xyz=pts;
 }));
 if(cursor!==raw.byteLength)throw Error('地图数据不完整');
 data.end=Math.ceil(Math.max(...data.tracks.map(track=>track.at(-1)[0]),data.events.at(-1)[0]));
 return data;
}
function load(){return pending??=decode()}
function init(canvas,draw,overview=false){
 const ctx=canvas.getContext('2d',{alpha:false});
 const cam={},defaultView=()=>Object.assign(cam,{angle:overview?(canvas.clientWidth<560?-.36:-1.11):0,tilt:overview?(canvas.clientWidth<560?.48:.91):.69,x:0,y:0,zoom:1});
 let drag,raf=0;
 function request(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;render()})}
 function reset(){defaultView();request()}
 function render(){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const d=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){
   canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
  }
  ctx.setTransform(d,0,0,d,0,0);ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
  const c=Math.cos(cam.angle),s=Math.sin(cam.angle),a=Math.cos(cam.tilt),b=Math.sin(cam.tilt);
  function model(target,scale,cx=w*.5,cy=h*.5){
   const k=scale*cam.zoom;
   const m=[k*c,-k*s,-k*s*a,-k*c*a,-k*b];
   const [x,y,z]=target;
   const ox=cx+cam.x*w-m[0]*x-m[1]*y,oy=cy+cam.y*h-m[2]*x-m[3]*y-m[4]*z;
   const project=(u,v,q)=>[ox+m[0]*u+m[1]*v,oy+m[2]*u+m[3]*v+m[4]*q];
   return Object.assign(project,{m,ox,oy,k});
  }
  draw({ctx,cam,w,h,d,model});
 }
 canvas.oncontextmenu=e=>e.preventDefault();
 const pointers=new Map();
 canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,[e.clientX,e.clientY]);
  drag={pan:e.button===2||e.shiftKey};
 };
 canvas.onpointermove=e=>{
  if(!pointers.has(e.pointerId))return;
  const [x,y]=pointers.get(e.pointerId),dx=e.clientX-x,dy=e.clientY-y;
  if(pointers.size===2){
   const [u,v]=[...pointers].find(([i])=>i!==e.pointerId)[1];
   cam.zoom=Math.min(24,Math.max(.35,cam.zoom*Math.hypot(x+dx-u,y+dy-v)/Math.max(1,Math.hypot(x-u,y-v))));
  }else if(drag.pan){cam.x+=dx/canvas.clientWidth;cam.y+=dy/canvas.clientHeight}
  else{cam.angle+=dx*.008;cam.tilt=Math.min(1.56,Math.max(-1.56,cam.tilt+dy*.008))}
  pointers.set(e.pointerId,[e.clientX,e.clientY]);request();
 };
 canvas.onpointercancel=canvas.onlostpointercapture=canvas.onpointerup=e=>pointers.delete(e.pointerId);
 canvas.onwheel=e=>{e.preventDefault();cam.zoom=Math.min(24,Math.max(.35,cam.zoom*Math.exp(-.00135*e.deltaY)));request()};
 canvas.ondblclick=reset;
 new ResizeObserver(request).observe(canvas);
 reset();
 return {cam,request,reset};
}
function dot(ctx,x,y,r,color,stroke){
 ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
 if(stroke){ctx.lineWidth=1.7;ctx.strokeStyle=stroke;ctx.stroke()}
}
function line(ctx,p,q,color,width=1){
 ctx.beginPath();ctx.moveTo(...p);ctx.lineTo(...q);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function title(ctx,text,x,y,color){
 ctx.font='600 12px -apple-system,Arial,sans-serif';
 const width=ctx.measureText(text).width+18;
 ctx.fillStyle='#fffffff2';ctx.beginPath();ctx.roundRect(x-width/2,y-11,width,22,11);ctx.fill();
 ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,x,y+.5);
}
function panorama(data,canvas,mini=false){
 const {tracks,names,events,attempts}=data;
 const state={time:data.end,active:names.map(()=>true),points:true,graphs:false,loops:!mini,follow:-1};
 const timeline=tracks.flatMap((t,r)=>t.map((frame,k)=>({frame,r,k}))).sort((a,b)=>a.frame[0]-b.frame[0]);
 const pixel=Array.from({length:32},(_,i)=>{
  const u= Math.max(0,Math.min(1,(i-2)/20)), k=1-u;
  return (255<<24)|((Math.round(99+143*k))<<16)|(Math.round(70+164*k)<<8)|Math.round(42+185*k);
 });
 let raster;
 const viewport=init(canvas,({ctx,w,h,d,model,cam})=>{
  const {time,active,follow}=state;
  const now=tracks.map(track=>track.findLastIndex(f=>f[0]<=time));
  const anchor=follow<0?null:tracks[follow][now[follow]];
  const scale=anchor?Math.min(w,h)/105:Math.min(w/(w<560?715:932),h/((w<560?880:510)*Math.abs(Math.cos(cam.tilt)) + 65));
  const u=mini?1:Math.min(1,time/820),center=[76*u,362*u,1];
  const P=model(anchor?anchor.slice(1,4):center,anchor?scale:scale*(2.25-1.25*Math.sqrt(u)));
  if(state.points){
   const W=canvas.width,H=canvas.height;
   if(!raster||raster.width!==W||raster.height!==H)raster=ctx.createImageData(W,H);
   const out=new Uint32Array(raster.data.buffer);out.fill(0xffffffff);
   const [a,b,c,f,g]=P.m.map(v=>v*d),ox=P.ox*d,oy=P.oy*d;
   const rad=Math.min(3,Math.max(1,Math.round((1+Math.sqrt(P.k)*.42)*d)));
   for(const {r,frame} of timeline){
    if(frame[0]>time)break;
    if(!active[r])continue;
    const pts=frame.xyz;
    for(let j=0;j<pts.length;j+=3){
     const x=pts[j],y=pts[j+1],z=pts[j+2],u=Math.floor(ox+a*x+b*y),v=Math.floor(oy+c*x+f*y+g*z);
     if(u<0||v<0||u>=W-rad||v>=H-rad)continue;
     const val=pixel[Math.max(0,Math.min(31,Math.floor((z+1.1)*3.2)))];
     for(let l=0;l<rad;l++)for(let m=0;m<rad;m++){
      const pos=u+m+(v+l)*W;if((val>>>0)<out[pos])out[pos]=val;
     }
    }
   }
   ctx.putImageData(raster,0,0);
  }
  const xy=(r,k)=>P(...tracks[r][k].slice(1,4));
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const [r,track] of tracks.entries()){
   if(!active[r]||now[r]<0)continue;
   if(state.graphs){
    const latest=track.findLastIndex(f=>f[5]>=0&&f[5]<=time);
    if(latest>=0){
     const [,x,y,z,,,nodes]=track[latest];
     for(const v of nodes){
      const q=P(x+v[0],y+v[1],z+v[2]);dot(ctx,...q,2.1,colors[r]);
     }
    }
   }
   ctx.beginPath();
   for(let k=0;k<=now[r];k++)ctx.lineTo(...xy(r,k));
   ctx.strokeStyle='#ffffffc7';ctx.lineWidth=mini?4.6:4.1;ctx.stroke();
   ctx.strokeStyle=colors[r];ctx.lineWidth=mini?2.6:2.2;ctx.stroke();
  }
  if(state.loops){
   const show=([t,a,i,b,j])=>t<=time&&active[a]&&active[b];
   for(const rec of attempts){
    const [t,a,i,b,j]=rec;
    if(t>time)break;
    if(time-t<4&&show(rec)){ctx.setLineDash([4,6]);line(ctx,xy(a,i),xy(b,j),'#8181888c');ctx.setLineDash([])}
   }
   for(const rec of events){
    const [t,a,i,b,j,source]=rec;
    if(t>time)break;
    if(!show(rec)||source===1)continue;
    const p=xy(a,i),q=xy(b,j),recent=time-t<12;
    line(ctx,p,q,recent?'#17171b':'#25253532',recent?1.8:1);
    if(recent)dot(ctx,...p,5,'#fff','#17171b');
   }
  }
  const occupied=[];
  for(let r=0;r<4;r++){
   if(!active[r]||now[r]<0)continue;
   const [x,y]=xy(r,now[r]);dot(ctx,x,y,5.4,colors[r],'white');
   if(x<0||x>w||y<0||y>h)continue;
   let tx=Math.max(35,Math.min(w-35,x)),ty=y<30?y+21:y-21;
   for(let k=0;k<5&&occupied.some(([a,b])=>Math.abs(tx-a)<65&&Math.abs(ty-b)<23);k++)ty+=y<h/2?24:-24;
   occupied.push([tx,ty]);line(ctx,[tx,ty],[x,y],colors[r]+'aa');
   title(ctx,names[r],tx,ty,colors[r]);
  }
  if(!mini){
   const units=[1,2,5,10,20,50,100,200].filter(n=>n*P.k<100).at(-1)||1;
   const x=20,y=h-18;
   ctx.strokeStyle='#535359';ctx.lineWidth=1.25;ctx.beginPath();ctx.moveTo(x,y-4);ctx.lineTo(x,y);ctx.lineTo(x+units*P.k,y);ctx.lineTo(x+units*P.k,y-4);ctx.stroke();
   ctx.font='11px system-ui';ctx.textAlign='left';ctx.fillStyle='#535359';ctx.fillText(units+' m',x,y-11);
  }
 },true);
 return {...viewport,state};
}
function robotControls(el,map,data){
 el.replaceChildren();
 data.names.forEach((name,i)=>{
  const btn=document.createElement('button');btn.style.setProperty('--robot',colors[i]);btn.textContent=name;
  btn.setAttribute('aria-pressed','true');btn.title='显示或隐藏 '+name;
  btn.onclick=()=>{map.state.active[i]=!map.state.active[i];btn.setAttribute('aria-pressed',map.state.active[i]);map.request();map.change?.()};
  el.append(btn);
 });
}
// Animate the change of coordinate frame with a rigid axis-angle rotation.
function partial(T,f){
 const angle=Math.acos(Math.max(-1,Math.min(1,(T[0][0]+T[1][1]+T[2][2]-1)/2)));
 const s=Math.sin(angle*f),c=Math.cos(angle*f);
 const axis=[T[2][1]-T[1][2],T[0][2]-T[2][0],T[1][0]-T[0][1]];
 const [u,v,w]=axis.map(x=>x/(Math.hypot(...axis)||1));
 return (x,y,z)=>{
  const r=(1-c)*(u*x+v*y+w*z);
  return [c*x+s*(v*z-w*y)+u*r+T[0][3]*f,c*y+s*(w*x-u*z)+v*r+T[1][3]*f,c*z+s*(u*y-v*x)+w*r+T[2][3]*f];
 };
}
const stages=['局部点云','实例分割','地标编码','场景图检索','地标对应','位姿求解','闭环验证'];
function inspect(data,canvas){
 const view={id:2,step:0,progress:1},name=d=>data.names[d.n];
 const viewport=init(canvas,({ctx,w,h,model})=>{
  const {step,progress,id}=view,ex=data.cases[id],split=step<5?1:1-progress;
  const pose=ex.poses[step===6?2:0],move=partial(pose,1-split);
  const scale=(1-split)*Math.min(w,h)/80+split*Math.min(w*.5,h)/79;
  const point=side=>model([0,0,1],scale,w*(.5+split*(side? .25:-.25)),h*.51);
  const layers=[];
  if(split>.99)line(ctx,[w/2,30],[w/2,h-20],'#e8e8ed');
  for(let side=0;side<2;side++){
   const d=ex.sides[side],P=point(side),color=colors[d.n],cloud=d.cloud;
   const xy=(x,y,z)=>side?P(...move(x,y,z)):P(x,y,z);
   ctx.save();
   if(split>.99){ctx.beginPath();ctx.rect(side*w/2,0,w/2,h);ctx.clip()}
   const size=Math.max(1.1,Math.min(3,.32*P.k));
   const pal=d.centers.map((_,i)=>'hsl('+((i*137.51)%360)+' 63% 42%)');
   for(let j=0;j<cloud.length;j+=4){
    const [x,y]=xy(cloud[j]/100,cloud[j+1]/100,cloud[j+2]/100),tag=cloud[j+3];
    if(step===0)ctx.fillStyle=cloud[j+2]>50?'#364c62':'#99a8b5';
    else if(step<3)ctx.fillStyle=tag<0?'#dadddf':pal[tag];
    else ctx.fillStyle=tag<0?'#b9bec450':color+(step<5?'79':'b9');
    ctx.fillRect(x,y,size,size);
   }
   const nodes=d.nodes.map(p=>xy(...p));
   layers.push(nodes);
   if(step===2||step===3){
    const pts=d.centers.map(p=>xy(...p));
    if(step===3){
     // Draw the strongest neighboring edges for legibility, not as a new matching rule.
     d.centers.forEach(([x,y,z],i)=>{
      const edges=d.centers.map(([a,b,c],j)=>[Math.hypot(x-a,y-b,z-c),j]).sort((a,b)=>a[0]-b[0]);
      for(const [dist,j] of edges.slice(1,4))if(dist<12)line(ctx,pts[i],pts[j],color+'75',1);
     });
    }
    for(const p of pts)dot(ctx,...p,2.55,color,'#fff');
    if(step===2&&d.codes){
     const chosen=d.codes.reduce((best,_,i)=>Math.hypot(...d.centers[i])<Math.hypot(...d.centers[best])?i:best,0);
     const x0=w*(.25+side*.5),width=Math.min(w*.39,285);
     dot(ctx,...pts[chosen],6,'#1d1d1f','#fff');
     line(ctx,pts[chosen],[x0,h-36],'#1d1d1f99');
     d.codes[chosen].forEach((v,i)=>{ctx.fillStyle=(v<0?'#db6b24':'#0071e3');ctx.globalAlpha=Math.min(1,Math.abs(v)/160+.12);ctx.fillRect(x0-width*.5+i*width/128,h-36,width/128+0.2,20)});
     ctx.globalAlpha=1;
    }
   }
   ctx.restore();
  }
  if(step===4){
   const stride=Math.ceil(ex.links.length/18);
   ex.links.forEach(([i,j],k)=>{
    if(k%stride)return;
    line(ctx,layers[0][i],layers[1][j],'#37374466',.9);
    for(const side of [0,1])dot(ctx,...layers[side][side?j:i],3,colors[ex.sides[side].n],'white');
   });
  }
  if(step>=5){
   const pose=partial(ex.poses[step===6?2:0],1);
   for(const [i,j] of ex.links){
    const p=ex.sides[0].nodes[i],q=pose(...ex.sides[1].nodes[j]);
    if(Math.hypot(...p.map((v,l)=>v-q[l]))>.9)continue;
    line(ctx,layers[0][i],layers[1][j],'#10101699',1.2);
    dot(ctx,...layers[0][i],3.1,'#1d1d1f','white');
   }
  }
  ex.sides.forEach((d,i)=>title(ctx,name(d)+'  ·  '+d.key,w*(.25+i*.5),18,colors[d.n]));
 });
 let animation;
 function set(id,step,motion=false){
  view.id=id;view.step=step;view.progress=1;
  cancelAnimationFrame(animation);
  if(motion&&step===5&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   const start=performance.now();
   function frame(t){const u=Math.max(0,Math.min(1,(t-start)/1400));view.progress=u*u*(3-2*u);viewport.request();if(u<1)animation=requestAnimationFrame(frame)}
   animation=requestAnimationFrame(frame);
  }
  viewport.request();
  const ex=data.cases[id],q=ex.query,[a,b]=ex.sides;
  const n=ex.links.filter(l=>l[2]<=.9).length;
  const witness=ex.witness?.map(([i,j])=>i+' / '+j).join(' 和 ');
  const captions=[
   ['从各自的坐标系出发','两台机器人分别用本机里程计叠加相邻扫描。图中的局部点云取自各自传感器周围 40 米，两侧尚未对齐。','每侧 '+a.scans+' 帧扫描 · 显示抽样'],
   ['让几何结构成为实例','TerraSeg 区分地面与前景，TokenGraph3D 将空间相邻、特征相似的点连成一组。不同颜色表示各自分出的实例，灰色是未选中的点。','本帧地标数　'+name(a)+'  '+a.centers.length+'　'+name(b)+'  '+b.centers.length],
   ['把每个实例压缩为一个地标','圆点是实例轮廓的几何中心。底部色带是黑点对应的 128 维 Utonia 描述子，橙蓝表示负值和正值。机器人保留历史观测，原始点云留在本机。','两侧各选距本机最近的地标，尚未配对'],
   ['在对方走过的地方检索','接收端结合地标形状、邻域布局和连续观测对历史图排序。'+name(ex.sides[q])+' 本次在 '+name(ex.sides[1-q])+' 选出 '+ex.top.join('、')+' 号图，当前展示第 '+ex.rank+' 名。','连线仅示意局部空间关系'],
   ['先找对应，再求位姿','两张图内的地标分别与对方比较，保留双向都选中对方的候选。图中包含历史地标，连线只画出一部分。此时仍有错误对应。','共 '+ex.links.length+' 对候选地标'],
   ['估计两机的相对位姿','KISS-Matcher 依据成对距离的一致性剔除冲突，在三维空间中估计旋转和平移。画面把 '+name(b)+' 的局部点云按该估计变换到 '+name(a)+'。','黑点标出初值下中心相距不超过 0.9 米的 '+n+' 对候选'],
   ['用另一次观测核验闭环',(witness?'图对 '+witness+' 分别提供支持。':'')+'本机里程计把两次估计换算到同一时刻。'+(ex.refit?'Open3D 对互为近邻的中心重新拟合，复核通过后采用精化位姿。':'系统保留经验证的位姿。')+'黑点仍按 0.9 米显示。','图对到齐 '+clock(ex.start)+'　确认 '+clock(ex.end)]
  ];
  return captions[step];
 }
 return {...viewport,set,view};
}
function stageControls(data,canvas,select,steps,explain,selected=2){
 const viewer=inspect(data,canvas);
 data.cases.forEach((demo,i)=>select.add(new Option(demo.sides.map(d=>data.names[d.n]).join('  ×  '),i)));
 select.value=selected;
 const buttons=stages.map((s,i)=>{
  const b=document.createElement('button');b.textContent=s;b.onclick=()=>show(+select.value,i,true);steps.append(b);return b;
 });
 function show(id,i,motion=false){
  if(id!==viewer.view.id)viewer.reset();
  select.value=id;buttons.forEach((b,k)=>b.setAttribute('aria-pressed',k===i));
  explain(...viewer.set(id,i,motion),i);
 }
 select.onchange=()=>show(+select.value,viewer.view.step);
 return {...viewer,show};
}
function optimize(data,canvas,select,render){
 const {cases,steps}=data.backend;
 let id=0,progress=0;
 const view=init(canvas,({ctx,model,w,h})=>{
  const start=Math.min(steps.length-2,Math.floor(progress)),alpha=progress-start;
  const item=cases[id];
  const T=steps[start].frames[id].map((a,i)=>a.map((x,j)=>x+alpha*(steps[start+1].frames[id][i][j]-x)));
  const project=model(T[1].map((v,j)=>v*.5+T[0][j]*.5),Math.min(w,h)/45);
  function transform(t,x,y,z){
   const c=Math.cos(t[3]),s=Math.sin(t[3]);
   return [t[0]+x*c-y*s,t[1]+x*s+y*c,t[2]+z];
  }
  for(const [i,{robot,key,points}] of item.scans.entries()){
   ctx.fillStyle=colors[robot]+'a0';const r=Math.min(4,Math.max(1.5,project.k*.13));
   for(let j=0;j<points.length;j+=3){
    const [x,y]=project(...transform(T[i],points[j]*.01,points[j+1]*.01,points[j+2]*.01));
    ctx.fillRect(x,y,r,r);
   }
  }
  const actual=project(...T[1]),estimated=project(...transform(T[0],...item.observation));
  line(ctx,actual,estimated,'#171719',2.4);
  dot(ctx,...actual,5.5,colors[item.scans[1].robot],'white');
  dot(ctx,...estimated,4,'white','#171719');
  item.scans.forEach(({robot,key},i)=>title(ctx,data.names[robot]+'  ·  '+key,w*(i?.75:.25),18,colors[robot]));
 });
 cases.forEach((c,i)=>select.add(new Option((i+1)+'　'+c.scans.map(s=>data.names[s.robot]).join(' × '),i)));
 function update(t){
  progress=Math.max(0,Math.min(steps.length-1,t));
  const index=Math.floor(progress);
  render(steps[0].error[id],steps[index].error[id],index,steps.length-1);
  view.request();
 }
 select.onchange=()=>{id=+select.value;view.reset();update(progress)};
 return {...view,update,end:steps.length-1};
}
return {optimize,load,panorama,robotControls,stageControls,clock,colors,stages};
})();
