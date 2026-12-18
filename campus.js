// The panorama uses archived map coordinates. Local pair geometry is transformed
// only by the three solver poses recorded in the replay, never by the overview.
const Campus=(()=>{
const $=id=>document.getElementById(id), colors=['#0071e3','#d6560a','#008563','#8b48d5'];
const clock=t=>[Math.floor(t/60),Math.floor(t%60)].map(v=>String(v).padStart(2,'0')).join(':');
let pending;
async function decode(){
 const res=await fetch('campus.bin');
 if(!res.ok)throw Error('校园数据暂时无法读取');
 const packed=await res.arrayBuffer();
 const buffer=await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 const size=new DataView(buffer).getUint32(0,true);
 const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,size)));
 if(crypto.subtle)data.digest=new Uint8Array(await crypto.subtle.digest('SHA-256',packed),0,8);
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
  if(cam.fitTilt)cam.tilt=cam.fitTilt(w,h);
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
  else{if(dy)cam.fitTilt=null;cam.angle+=dx*.008;cam.tilt=Math.min(1.56,Math.max(-1.56,cam.tilt+dy*.008))}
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
 const pixel=zLut;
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
     const val=pixel[Math.max(0,Math.min(11,Math.floor(z+1.35)))];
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
// Display samples use exactly the native node order of each archived graph.
let layerPromise;
function layers(){return layerPromise??=readLayers()}
async function readLayers(){
 const [data,res]=await Promise.all([load(),fetch('levels.bin')]);
 if(!res.ok)throw Error('实例采样暂时无法读取');
 const buffer=await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 const view=new DataView(buffer);
 const fail=()=>{throw Error('地图和实例版本不一致，请刷新页面')};
 if(view.getUint32(0)!==0x534c4d31)fail();
 if(data.digest&&data.digest.some((b,i)=>b!==view.getUint8(4+i)))fail();
 let p=12;
 function read(){const n=view.getUint16(p,true);p+=2;return n}
 for(const track of data.tracks)track.forEach((frame,k)=>{
  if(frame[5]<0)return;
  if(read()!==k||read()!==frame[6].length)fail();
  frame.masks=frame[6].map(center=>{
   const count=read(),xyz=new Float32Array(3*read());
   for(let j=0;j<xyz.length;j++,p+=2)xyz[j]=center[j%3]+view.getInt16(p,true)/50;
   return {count,xyz};
  });
 });
 if(p!==view.byteLength)fail();
 return data;
}
const ink=['#246dc5','#1e9c8f','#e18752','#7769b5','#bf6078','#419bb4','#c99c47','#578e78','#4358a3','#1692a4'];
const heightScale=['#cfdfec','#b9d6e3','#99c8d9','#78b9cf','#51abc6','#389cbc','#238cb2','#337ba1','#396889','#315777','#ae916b','#d7925e'];
function rgb(hex){return Number.parseInt(hex.replace(/#(..)(..)(..)/,'ff$3$2$1'),16)>>>0}
const zLut=heightScale.map(rgb);
function nodesFor(frame,r,k,local=false){
 const origin=local?[0,0,0]:frame.slice(1,4);
 return frame[6].map((center,i)=>{
  const pt=center.map((v,j)=>v+origin[j]),color=ink[(i*7+k*3+r)%ink.length];
  return {r,k,pt,origin,color,packed:rgb(color),i,...frame.masks[i]};
 });
}
// Links are a sparse view of within-frame geometry, never new loop closures.
function drawGraph(ctx,P,nodes,radius,selected,pick){
 const coords=nodes.map(n=>P(...n.pt));
 for(let i=0;i<nodes.length;i++){
  const [x,y,z]=nodes[i].pt;
  const adjacent=nodes.map(({pt:[u,v,t]},j)=>[j,(x-u)**2+(y-v)**2+(z-t)**2])
   .filter(([j,d])=>j!==i&&d<35**2).sort((a,b)=>a[1]-b[1]).slice(0,3);
  for(const [j] of adjacent){
   const highlight=nodes[i]===selected||nodes[j]===selected;
   line(ctx,coords[i],coords[j],highlight?'#13243e':'#4a688b77',highlight?2:.85);
  }
 }
 nodes.forEach((n,i)=>{
  dot(ctx,...coords[i],radius,n.color,'#ffffffe5');pick?.push([...coords[i],n]);
 });
}
// Detail packets keep the local scan coordinates and the same mask indices as the overview.
let detailPromise;
function overview(){return detailPromise??=readDetails()}
async function readDetails(){
 const [data,res]=await Promise.all([layers(),fetch('instances.bin')]);
 if(!res.ok)throw Error('实例细节暂时无法读取');
 const buffer=await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 const view=new DataView(buffer),size=view.getUint32(0,true);
 const {digest,scenes}=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,size)));
 const fail=()=>{throw Error('实例细节与场景图不匹配，请刷新页面')};
 if(scenes.length!==data.names.length||data.digest?.some((b,i)=>digest[i]!==b))fail();
 let p=4+size;
 function points(count){
  const out=new Float32Array(count*3);
  for(let j=0;j<out.length;j++,p+=2)out[j]=view.getInt16(p,true)*.01;
  return out;
 }
 data.details=scenes.map(({name,key:k,example,bg,masks},r)=>{
  const f=data.tracks[r][k];
  if(name!==data.names[r]||masks.length!==f.masks?.length||!masks[example])fail();
  const background=points(bg),nodes=nodesFor({...f,6:masks.map(m=>m[0])},r,k,true);
  const xyz=new Float32Array(background.length+nodes.reduce((s,n)=>s+3*n.count,0));
  xyz.set(background);
  let cursor=background.length;
  nodes.forEach((n,i)=>{
   if(n.count!==masks[i][1])fail();
   n.xyz=points(n.count);n.fine=points(masks[i][2]);
   xyz.set(n.xyz,cursor);cursor+=n.xyz.length;
   n.world=f[6][i].map((v,j)=>v+f[j+1]);
  });
  const focus=nodes[example];
  focus.color=colors[r];focus.packed=rgb(focus.color);
  return {r,k,nodes,xyz,background,focus};
 });
 if(p!==view.byteLength)fail();
 return data;
}
// Fit each observed object once. Both point densities use exactly the same camera.
function inspectionView(n){
 const p=n.fine.length?n.fine:n.xyz;
 let xx=0,yy=0,xy=0;
 for(let i=0;i<p.length;i+=3){
  const x=p[i]-n.pt[0],y=p[i+1]-n.pt[1];xx+=x*x;yy+=y*y;xy+=x*y;
 }
 let angle=-.5*Math.atan2(2*xy,xx-yy);
 if(n.pt[0]*Math.sin(angle)+n.pt[1]*Math.cos(angle)<0)angle+=Math.PI;
 angle+=.32;
 const tilt=1.36,c=Math.cos(angle),s=Math.sin(angle),a=Math.cos(tilt),b=Math.sin(tilt);
 const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
 for(let i=0;i<p.length;i+=3){
  const x=p[i],y=p[i+1],z=p[i+2],v=s*x+c*y;
  const q=[c*x-s*y,v*a+z*b,-v*b+z*a];
  for(let j=0;j<3;j++){lo[j]=Math.min(lo[j],q[j]);hi[j]=Math.max(hi[j],q[j])}
 }
 const [u,v,t]=lo.map((x,j)=>(x+hi[j])*.5),y=v*a-t*b;
 return {angle,tilt,center:[u*c+y*s,y*c-u*s,v*b+t*a],span:hi.map((x,j)=>Math.max(.2,x-lo[j]))};
}
// Depth-sorted, shaded point splats. There are no triangles across missing returns.
function portrait(ctx,n,fine,cx,cy,w,h,yaw,pitch,zoom=1){
 const view=n.view??=inspectionView(n),[x,y,z]=view.center,[width,height,depth]=view.span;
 const k=zoom*Math.min(w/width,h/height);
 const c=Math.cos(view.angle+yaw),s=Math.sin(view.angle+yaw);
 const a=Math.cos(view.tilt+pitch),b=Math.sin(view.tilt+pitch);
 const p=fine?n.fine:n.xyz,rad=Math.max(1.05,Math.min(4.2,k*.027));
 const layers=Array.from({length:40},()=>[]);
 for(let i=0;i<p.length;i+=3){
  const u=p[i]-x,v=p[i+1]-y,t=p[i+2]-z,j=s*u+c*v;
  const f=Math.max(0,Math.min(39,Math.floor(20+30*(t*a-j*b)/depth+7*t/height)));
  layers[f].push(cx+k*(c*u-s*v),cy-k*(j*a+t*b));
 }
 const base=[1,3,5].map(i=>parseInt(n.color.slice(i,i+2),16));
 layers.forEach((points,i)=>{
  if(!points.length)return;
  const tone=base.map(v=>Math.round(v*(.46+i*.013)+Math.max(0,i-17)*3.2));
  ctx.fillStyle='rgb('+tone.join(',')+')';ctx.beginPath();
  for(let j=0;j<points.length;j+=2){
   ctx.moveTo(points[j]+rad,points[j+1]);ctx.arc(points[j],points[j+1],rad,0,Math.PI*2);
  }
  ctx.fill();
 });
}
function hierarchy(data,canvas){
 const state={active:data.names.map(()=>true)},local=data.details,raw=[],graphs=[];
 data.tracks.forEach((track,r)=>{
  track.forEach((f,k)=>{
   raw.push({r,xyz:f.xyz});
   if(f.masks)graphs.push({r,k,nodes:nodesFor(f,r,k),pos:f.slice(1,4)});
  });
  $('region').add(new Option(data.names[r]+' · 帧 '+local[r].k,r));
 });
 let mode=0,region=-1,fine=true,examples=true,isolated=false;
 let picks=[],tiles=[],selected,anchor,raster,pixelIds,hitNodes,start;
 const labels=['','实测点云','几何实例','场景图'];
 const guide=['点选节点可追溯原始实例。拖动旋转，右键平移，滚轮缩放。','颜色随高度变化。选择单帧查看原始观测。','每种颜色区分本帧中的实例。点选实例查看分割。','连线表示同一帧内的邻近关系。点击节点查看实例。'];
 const gallery=()=>region<0&&examples&&(mode===0||mode===2);
 const buttons=Array.from($('layerMode').children);
 const density=Array.from($('density').children);
 function caption(){
  const detail=region>=0&&(mode===0||mode===2);
  $('region').value=region;$('robots').hidden=region>=0;
  $('exemplars').hidden=region>=0||!(mode===0||mode===2);
  $('exemplars').textContent=examples?'查看原位分布':'查看实例特写';
  $('exemplars').setAttribute('aria-pressed',examples);
  $('detailTools').hidden=region<0&&!(gallery()&&mode===2);
  $('toStack').hidden=region<0;
  $('isolate').hidden=!detail;
  $('isolate').textContent=isolated?'查看局部场景':'查看单体';
  $('density').hidden=!detail&&!(gallery()&&mode===2);
  buttons.forEach((el,j)=>el.setAttribute('aria-pressed',j===mode));
  density.forEach((el,j)=>el.setAttribute('aria-pressed',j===+fine));
  let text=guide[mode];
  if(gallery())text='每台机器人各选一个实例，分别放大。点击特写查看单体，拖动旋转，右键平移，滚轮缩放。';
  if(region<0&&mode===2&&!examples)text='全景按原位抽样显示。不同帧的颜色不代表同一身份。';
  if(selected){
   const n=selected;
   text=data.names[n.r]+' · 帧 '+n.k+' · 实例 '+(n.i+1)+'　分割采样 '+n.count.toLocaleString()+' 点';
   if(n.fine)text+='　实测细节 '+(n.fine.length/3).toLocaleString()+' 点';
   if(isolated)text+='　拖动旋转，滚轮缩放。';
   if(!n.fine)text+='　全景显示 '+(n.xyz.length/3)+' 点';
  }
  if(region<0&&!state.active.some(Boolean))text='选择下方的机器人，显示它的观测。';
  $('layerCaption').textContent=text;
 }
 const camera=init(canvas,({ctx,model,w,h,d,cam})=>{
  picks=[];tiles=[];hitNodes=null;
  const stack=mode===0,single=region>=0,active=r=>single?r===region:state.active[r];
  if(isolated){
   portrait(ctx,selected,fine,w*(.5+cam.x),h*(.5+cam.y),w*.86,h*.8,cam.angle,cam.tilt,cam.zoom);
   return;
  }
  const show=gallery(),small=w<630;
  const height=stack?h*(show?(small?.22:.29):.325):h;
  const scene=local[region],focus=anchor||scene?.focus;
  const target=single?(mode===2||stack?focus.pt:[0,0,0]):[63,380,1];
  const scale=single&&stack?Math.min(w/44,height/16):single&&mode===2?Math.min(w/24,h/15):
   Math.min(w/(single?86:944),height/((single?77:470)*Math.cos(cam.tilt)+(single?12:45)));
  const proj=i=>model(target,scale,w*.5,stack?h*.5+(2-i)*(h-height)*.5:h*.5);
  const W=canvas.width,H=canvas.height;
  const P=proj(1),Q=proj(2),R=proj(3);
  function examplesRow(){
   const order=n=>stack?R(...n.world)[0]:n.world[0]*Math.cos(1.2)+n.world[1]*Math.sin(1.2);
   const list=local.filter(g=>active(g.r)).map(g=>g.focus).sort((a,b)=>order(a)-order(b));
   if(!list.length)return;
   const cols=Math.min(list.length,stack&&!small?4:2);
   const rows=Math.ceil(list.length/cols),top=stack?height+16:0;
   const dx=w/cols,dy=(h-2*top)/rows;
   list.forEach((n,j)=>{
    const row=Math.floor(j/cols),offset=(cols-Math.min(cols,list.length-row*cols))/2;
    const x=dx*(offset+j%cols+.5),y=top+dy*(row+.5);
    const tw=Math.min(dx*.83,dy*1.43),th=Math.max(18,dy-41);
    const color=colors[n.r];
    if(stack){
     const a=R(...n.world),b=P(...n.world);
     if(!small){
      ctx.setLineDash([3,5]);line(ctx,a,[x,y-dy*.5+3],color+'80');
      line(ctx,[x,y+dy*.5-3],b,color+'80');ctx.setLineDash([]);
     }
     for(const pt of [a,b]){
      dot(ctx,...pt,6,'#fff',color);dot(ctx,...pt,3.2,color);
     }
    }
    ctx.save();ctx.beginPath();ctx.rect(x-dx*.5,y-dy*.5,dx,dy);ctx.clip();
    portrait(ctx,n,stack||fine,x+(stack?0:cam.x*dx),y-13+(stack?0:cam.y*dy),tw,th,stack?0:cam.angle,stack?0:cam.tilt,stack?1:cam.zoom);
    title(ctx,data.names[n.r]+'  ·  实例 '+(n.i+1)+'  ›',x,y+dy*.5-14,color);
    ctx.restore();
    tiles.push({x,y,dx,dy,n});
   });
  }
  if(show&&!stack){examplesRow();return}
  if(!raster||raster.width!==W||raster.height!==H)raster=ctx.createImageData(W,H);
  const pixels=new Uint32Array(raster.data.buffer);
  pixels.fill(0xffffffff);
  const frames=single?[local[region]]:graphs.filter(g=>active(g.r));
  if((single&&stack)||mode===2){
   if(!pixelIds||pixelIds.length!==W*H)pixelIds=new Uint16Array(W*H);
   pixelIds.fill(0);hitNodes=[null];
  }
  function painter(T,diameter){
   const [a,b,c,e,g]=T.m.map(n=>n*d),ox=T.ox*d,oy=T.oy*d;
   const radius=Math.max(1,Math.round(d*diameter));
   const top=stack&&T===P?H-height*d:stack&&T===Q?height*d:0;
   const bottom=stack&&T===Q?H-height*d:H;
   return (xyz,origin,color,id=0)=>{
    const dx=origin?.[0]||0,dy=origin?.[1]||0,dz=origin?.[2]||0;
    for(let j=0;j<xyz.length;j+=3){
     const x=xyz[j]+dx,y=xyz[j+1]+dy,z=xyz[j+2]+dz;
     const u=Math.floor(ox+a*x+b*y),v=Math.floor(oy+c*x+e*y+g*z);
     if(u<0||v<top||u>=W-radius||v>=bottom-radius)continue;
     const val=color||zLut[Math.max(0,Math.min(11,Math.floor(z+1.35)))];
     for(let t=0;t<radius;t++)for(let m=0;m<radius;m++){
      const pos=u+m+(v+t)*W;
      if(color||val<pixels[pos])pixels[pos]=val;
      if(id)pixelIds[pos]=id;
     }
    }
   };
  }
  const size=single?Math.min(3,Math.max(1.5,P.k*.24)):Math.min(2,Math.max(.8,P.k*.7));
  if(!mode||mode===1){
   const paint=painter(P,size);
   for(const f of (single?frames:raw))if(active(f.r))paint(f.xyz);
  }
  if((!mode||mode===2)&&!show){
   if(single&&mode===2)painter(Q,1.6)(scene.background,null,rgb('#dce4ec'));
   const paint=painter(Q,single?size+.45:size+.2);
   for(const f of frames)for(const n of f.nodes){
    paint(single&&fine?n.fine:n.xyz,n.origin,n.packed,hitNodes?hitNodes.push(n)-1:0);
   }
  }
  ctx.putImageData(raster,0,0);
  if(!single&&(!mode||mode===1)){
   ctx.save();
   if(stack){ctx.beginPath();ctx.rect(0,h-height,w,height);ctx.clip()}
   ctx.lineJoin='round';
   data.tracks.forEach((track,r)=>{
    if(!active(r))return;
    ctx.beginPath();for(const f of track)ctx.lineTo(...P(...f.slice(1,4)));
    ctx.strokeStyle='#ffffffbe';ctx.lineWidth=3.7;ctx.stroke();
    ctx.strokeStyle=colors[r];ctx.lineWidth=1.9;ctx.stroke();
   });ctx.restore();
  }
  if(!mode||mode===3){
   const cells=new Set(),leaders=new Set(),clusters=[];
   for(const f of frames){
    const spacing=Math.max(8,Math.min(42,28/R.k));
    const cell=single?0:f.pos.slice(0,2).map(x=>Math.round(x/spacing)).join(',');
    if(cells.has(cell))continue;
    cells.add(cell);
    const group=[];
    for(const n of [...f.nodes].sort((a,b)=>b.count-a.count)){
     if(single||group.every(m=>Math.hypot(m.pt[0]-n.pt[0],m.pt[1]-n.pt[1])>spacing*.27))group.push(n);
     if(!single&&group.length>=6)break;
    }
    clusters.push(group);
    if(!stack||show||selected||!group.length)continue;
    const pt=group[0].pt,bucket=Math.floor(R(...pt)[0]/(w/8));
    if(leaders.has(bucket))continue;
    leaders.add(bucket);ctx.setLineDash([3,5]);line(ctx,P(...pt),R(...pt),'#6e87a388');ctx.setLineDash([]);
   }
   ctx.save();
   if(stack){ctx.beginPath();ctx.rect(0,0,w,height);ctx.clip()}
   for(const group of clusters)drawGraph(ctx,R,group,single?4:Math.min(4,2.15+.6*R.k),selected,picks);
   if(show){
    for(const {r,nodes,focus} of local){
     if(!active(r))continue;
     const [x,y,z]=focus.world;
     const near=nodes.map(n=>[n,Math.hypot(n.world[0]-x,n.world[1]-y,n.world[2]-z)])
      .filter(([n,d])=>n!==focus&&d<35).sort((a,b)=>a[1]-b[1]).slice(0,3);
     for(const [other] of near){
      line(ctx,R(...focus.world),R(...other.world),colors[r],1);
      dot(ctx,...R(...other.world),2.5,other.color,'#fff');
     }
    }
   }
   ctx.restore();
   if(stack)picks=picks.filter(([,y])=>y<=height);
  }
  if(selected){
   const n=selected;
   if(stack&&!show){ctx.setLineDash([5,3]);line(ctx,P(...n.pt),R(...n.pt),'#25354a',1.5);ctx.setLineDash([])}
   for(const i of stack?(show?[1,3]:[1,2,3]):[mode]){
    const T=proj(i),[u,v]=T(...n.pt);
    if(i!==3&&!(single&&i===2)&&!show){
     for(let j=0;j<n.xyz.length;j+=3){
      const p=T(...n.origin.map((x,k)=>x+n.xyz[j+k]));dot(ctx,...p,2,n.color);
     }
    }
    dot(ctx,u,v,9,'#ffffff33','#152942');
   }
  }
  if(show)examplesRow();
  if(stack)for(const i of [1,2,3]){
   const label=show&&i===2?'实例特写 · 分别放大':labels[i];
   title(ctx,label,show&&i===2?65:36,[0,h-height+14,height+4,14][i],'#354c62');
  }
 });
 function campusTilt(w,h){
  const cosine=(h*(gallery()?(w<630?.22:.29):.325)*944/w-45)/470;
  return Math.acos(Math.max(.24,Math.min(.56,cosine)));
 }
 function reset(){
  camera.reset();
  const portraitView=isolated||gallery()&&mode===2;
  Object.assign(camera.cam,{angle:portraitView?0:region<0?-1.2:-.35,
   tilt:portraitView?0:mode===0?1.28:mode===2&&region>=0?1:.65,
   fitTilt:mode===0&&region<0?campusTilt:null});
  if(!isolated)selected=region<0?null:anchor||((mode===2||mode===0)?local[region].focus:null);
  caption();
 }
 function change(){selected=null;caption();camera.request()}
 $('region').onchange=()=>{region=+$('region').value;anchor=null;isolated=false;reset()};
 $('exemplars').onclick=()=>{examples=!examples;reset()};
 $('toStack').onclick=()=>{region=-1;mode=0;anchor=null;examples=true;isolated=false;reset()};
 function inspect(n){
  anchor=selected=n;region=n.r;mode=2;isolated=true;reset();
 }
 $('isolate').onclick=()=>{
  if(!isolated)inspect(selected||anchor||local[region].focus);
  else{isolated=false;reset()}
 };
 buttons.forEach((b,i)=>b.onclick=()=>{mode=i;isolated=false;reset()});
 density.forEach((b,i)=>b.onclick=()=>{fine=!!i;caption();camera.request()});
 reset();
 canvas.ondblclick=reset;
 const tileAt=e=>tiles.find(t=>Math.abs(t.x-e.offsetX)<t.dx/2&&Math.abs(t.y-e.offsetY)<t.dy/2);
 canvas.addEventListener('pointermove',e=>{if(!e.buttons)canvas.style.cursor=tileAt(e)?'pointer':''});
 canvas.addEventListener('pointerdown',e=>{start=e.button===0&&e.isPrimary?[e.clientX,e.clientY]:null});
 canvas.addEventListener('pointerup',e=>{
  if(isolated||!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
  const tile=tileAt(e);
  if(tile){fine=mode===0||fine;inspect(tile.n);return}
  selected=null;let best=13;
  if(hitNodes){
   const scale=canvas.width/canvas.clientWidth,px=Math.floor(e.offsetX*scale),py=Math.floor(e.offsetY*scale);
   const limit=Math.ceil(5*scale);
   for(let dy=-limit;dy<=limit;dy++)for(let dx=-limit;dx<=limit;dx++){
    if(px+dx<0||px+dx>=canvas.width)continue;
    const id=pixelIds[(py+dy)*canvas.width+px+dx],dist=Math.hypot(dx,dy)/scale;
    if(id&&dist<best){best=dist;selected=hitNodes[id]}
   }
  }
  for(const [x,y,n] of picks){
   const dist=Math.hypot(e.offsetX-x,e.offsetY-y);
   if(dist<best){best=dist;selected=n}
  }
  if(selected?.fine)anchor=selected;
  caption();camera.request();
 });
 $('homeMap').onclick=reset;
 function expand(){const open=$('atlas').classList.toggle('large');$('atlasExpand').textContent=open?'还原':'放大'}
 $('atlasExpand').onclick=expand;
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('atlas').classList.contains('large'))expand()});
 $('mapHint').hidden=true;
 return {state,reset,change,request:camera.request};
}
function ranking(data,canvas){
 let pair,step=0,index=0;
 const viewport=init(canvas,({ctx,w,h,model})=>{
  if(!pair)return;
  const rows=[pair.sides[pair.query],pair.sides[1-pair.query]];
  line(ctx,[w/2,20],[w/2,h-10],'#e8e8ed');
  rows.forEach(({n:r,key},side)=>{
   const k=side?pair.top[index]:key,f=data.tracks[r][k];
   const nodes=nodesFor(f,r,k,true);
   const P=model([0,0,1],Math.min(w*.5,h)/80,(side+.5)*w*.5,h*.52);
   ctx.save();ctx.beginPath();ctx.rect(side*w/2,0,w/2,h);ctx.clip();
   const size=Math.min(4,Math.max(1.65,P.k*.5));
   for(const n of nodes){
    ctx.fillStyle=n.color+(step?'58':'df');
    for(let j=0;j<n.xyz.length;j+=3)ctx.fillRect(...P(...n.xyz.subarray(j,j+3)),size,size);
   }
   if(step)drawGraph(ctx,P,nodes,3.3);
   title(ctx,(side?'候选':'新图')+' · '+data.names[r]+' / '+k,(side+.5)*w*.5,18,colors[r]);
   ctx.restore();
  });
 });
 const steps=Array.from($('rankSteps').children);
 steps.forEach((b,i)=>b.onclick=()=>{
  step=i;steps.forEach((el,j)=>el.setAttribute('aria-pressed',i===j));viewport.request();
 });
 steps[1].click();
 function select(i){
  index=i;
  Array.from($('rankList').children).forEach((b,j)=>b.setAttribute('aria-pressed',j===i));
  $('rankNote').textContent='本例核验的是第 '+pair.rank+' 名。相邻帧可能都来自同一处，不应把其他候选当作误匹配。';
  $('rankLegend').textContent='两图分别居中，朝向沿用展示底图。实际检索不使用机间位姿。';
  viewport.request();
 }
 return ex=>{
  pair=ex;
  const r=pair.sides[1-pair.query].n;
  $('rankList').replaceChildren(...pair.top.map((k,i)=>{
   const b=document.createElement('button');
   b.innerHTML='<b>'+(i+1)+'</b>　'+data.names[r]+' · 帧 '+k+'<span>'+data.tracks[r][k][6].length+' 个实例</span>';
   b.onclick=()=>select(i);return b;
  }));
  select(pair.rank-1);viewport.reset();
 };
}
return {hierarchy,overview,layers,ranking,optimize,load,panorama,robotControls,stageControls,clock,colors,stages};
})();
