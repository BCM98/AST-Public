/** AST offline VFX recipe and custom Three.js point shader. Original, dependency-free preset math. */
export const SCHEMA='ast.vfx/1';
export const PERIOD=6;
const TAU=2*Math.PI;
export const PRESETS=Object.freeze({
  spirit:Object.freeze({schema:SCHEMA,style:'spirit',color:'#46e5c5',accent:'#d4fff3',rate:105,lifetime:3.15,speed:1.0,spread:1.2,gravity:.10,size:6.5,seed:3082}),
  fire:Object.freeze({schema:SCHEMA,style:'fire',color:'#f57934',accent:'#ffe793',rate:67,lifetime:2.2,speed:2.10,spread:.8,gravity:.32,size:6.2,seed:7348}),
  blossom:Object.freeze({schema:SCHEMA,style:'blossom',color:'#f380ae',accent:'#ffe6ef',rate:57,lifetime:3.55,speed:.8,spread:1.55,gravity:1.2,size:9,seed:263}),
});
const limits=Object.freeze({rate:[5,180,true],lifetime:[.25,4],speed:[.15,3.5],spread:[.1,2],gravity:[-1.8,1.8],size:[1,14],seed:[0,4294967295,true]});
const activeKeys=['schema','style','color','accent',...Object.keys(limits)];
const styles=Object.keys(PRESETS);
export function normalizeVfxPreset(v) {
  if(!v||typeof v!=='object'||Array.isArray(v)||v.schema!==SCHEMA)throw Error('Không đúng định dạng '+SCHEMA+'.');
  if(Object.keys(v).length!==activeKeys.length||Object.keys(v).some(k=>!activeKeys.includes(k)))throw Error('Thiếu hoặc thừa thông số VFX.');
  if(!styles.includes(v.style))throw Error('Không nhận dạng được kiểu hiệu ứng.');
  for(const key of ['color','accent']) if(typeof v[key]!=='string'||!/^#[\da-f]{6}$/i.test(v[key]))throw Error('Màu phải là mã hex sáu ký tự.');
  const out={schema:SCHEMA,style:v.style,color:v.color.toLowerCase(),accent:v.accent.toLowerCase()};
  for(const [key,[lo,hi,integer]] of Object.entries(limits)){
    const x=v[key];
    if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi||(integer&&!Number.isInteger(x)))throw Error('Thông số ngoài giới hạn: '+key+'.');
    out[key]=x===0?0:x;
  }
  return out;
}
const mod=(x,n)=>((x%n)+n)%n;
function hash(seed,n,c){
  let h=(seed^Math.imul(n+23,0x85ebca6b)^Math.imul(c+71,0xc2b2ae35))>>>0;
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/4294967296;
}
/** Evaluate by absolute time, no accumulated state or RNG; shader attributes use resulting alpha/birth. */
export function evaluateVfx(preset,time,out,opacity,sizes,variations){
  if(!Number.isFinite(time))throw Error('Thời điểm không hợp lệ.');
  const t=mod(time,PERIOD), rate=preset.rate, seed=preset.seed, cycle=rate*PERIOD;
  const latest=Math.floor(t*rate), countMax=Math.ceil(rate*preset.lifetime)+1;
  if(out.length<countMax*3 || opacity.length<countMax || sizes.length<countMax || variations.length<countMax)throw Error('Bộ đệm hạt quá nhỏ.');
  let n=0;
  for(let ix=latest;ix>=latest-countMax+1;ix--){
    const k=mod(ix,cycle), age=t-ix/rate, life=preset.lifetime*(.71+.29*hash(seed,k,0)), frac=age/life;
    if(frac<0||frac>=1)continue;
    const r1=hash(seed,k,1),r2=hash(seed,k,2),r3=hash(seed,k,3),r4=hash(seed,k,4),r5=hash(seed,k,5);
    const alpha=Math.max(0,Math.min(1,frac*11,(1-frac)*4.2));
    let x,y,z;
    if(preset.style==='spirit'){
      const arm=(k%3)*TAU/3;
      const angle=arm+(t-age)*(2*TAU/PERIOD) + age*(1.85+preset.speed*.25)+(r1-.5)*.93;
      const radius=(.13+frac*.81)+(r2-.25)*preset.spread*(.16+.48*frac);
      x=Math.cos(angle)*radius;z=Math.sin(angle)*radius;
      y=.23+age*preset.speed*(.55+.38*r3)-.18*preset.gravity*age*age+.16*Math.sin(angle*1.4)*frac;
    }else if(preset.style==='fire'){
      const angle=r1*TAU;
      const radius=(.16+.5*age)*(r2*r2+.10)*preset.spread;
      x=Math.cos(angle)*radius;z=Math.sin(angle)*radius;
      y=.15+age*preset.speed*(.26+.61*r3)-.25*preset.gravity*age*age;
    }else{
      x=(r1-.5)*preset.spread*2.3 + Math.sin(age*3+r2*TAU)*(.13+age*.09);
      z=(r2-.5)*preset.spread*2.3 + Math.cos(age*1.9+r3*TAU)*.24*age;
      y=2.85+r3*.5-age*preset.speed*(.26+.17*r4)-.10*preset.gravity*age*age;
    }
    out[n*3]=x;out[n*3+1]=y;out[n*3+2]=z;
    opacity[n]=alpha*(.40+.60*r4)*(y<0?Math.max(0,1+y*10):1);
    sizes[n]=preset.size*(.56+r5*.88)*(.77+.23*alpha);
    variations[n]=r3;
    n++;
  }
  return n;
}
const VS=`
attribute float alpha;attribute float size;attribute float variation;
uniform float pixels;
varying float vAlpha;varying float vRand;
void main(){
  vec4 view=modelViewMatrix*vec4(position,1.0);
  vAlpha=alpha;vRand=variation;gl_Position=projectionMatrix*view;
  gl_PointSize=clamp(size*pixels*(8.0/max(1.0,-view.z)),1.0,44.0);
}`;
const FS=`
uniform vec3 mainColor;uniform vec3 coreColor;uniform float blossom;uniform float phase;
varying float vAlpha;varying float vRand;
void main(){
  vec2 p=gl_PointCoord*2.0-1.0;float angle=6.2831853*vRand+phase;
  p=vec2(cos(angle)*p.x-sin(angle)*p.y,sin(angle)*p.x+cos(angle)*p.y);
  float d=length(mix(p,p*vec2(1.57,.85),blossom));
  float a=mix(exp(-4.0*d*d)*(1.0-smoothstep(.65,1.0,d)),1.0-smoothstep(.63,.98,d),blossom)*vAlpha;
  if(a<.008)discard;
  vec3 c=mix(coreColor,mainColor,smoothstep(.06,.72,d));
  gl_FragColor=vec4(c,a*.78);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const limitBytes=16*1024;
const bindName={color:'color',accent:'accent',rate:'rate',life:'lifetime',speed:'speed',spread:'spread',gravity:'gravity',size:'size',seed:'seed'};
const suffix={rate:' hạt/s',life:' s',speed:' m/s',spread:' m',gravity:' m/s²',size:' px'};
const FMT=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2});
const CLOCK=new Intl.NumberFormat('vi-VN',{minimumFractionDigits:2,maximumFractionDigits:2});

async function mount() {
  const by=id=>document.getElementById('vfx-'+id);
  if(!by('canvas'))return;
  let preset=normalizeVfxPreset(PRESETS.spirit), time=2.6, playing=false, view=null, last=0, renderQueued=false;
  const status=(text,isError=false)=>{by('status').textContent=text;by('status').classList.toggle('error',isError);};
  function readControls() {
    by('sample').value=preset.style;
    for(const [id,key] of Object.entries(bindName))by(id).value=String(preset[key]);
    refreshLabels();
  }
  function refreshLabels() {
    for(const [id,key] of Object.entries(bindName))if(suffix[id])by(id+'-value').textContent=FMT.format(preset[key])+suffix[id];
  }
  function showTime() {
    by('time').value=String(time);
    by('time-value').textContent=CLOCK.format(time)+' s';
  }
  function setPlaying(v) {
    playing=v;last=0;
    by('play').textContent=playing?'Tạm dừng':'Phát';
    by('play').setAttribute('aria-pressed',String(playing)); schedule();
  }
  function schedule() {if(!renderQueued){renderQueued=true;requestAnimationFrame(frame);}}
  const capacity=180*4+1;
  const positions=new Float32Array(capacity*3), alpha=new Float32Array(capacity), sizes=new Float32Array(capacity), variations=new Float32Array(capacity);
  function frame(now) {
    renderQueued=false;
    if(playing){if(last)time=mod(time+Math.min(.05,(now-last)*.001),PERIOD);last=now;showTime();}
    const count=evaluateVfx(preset,time,positions,alpha,sizes,variations);
    by('count').textContent=String(count)+' hạt';
    if(view)view.draw(count,preset,time);
    if(playing)schedule();
  }
  readControls();showTime();
  by('play').addEventListener('click',()=>setPlaying(!playing));
  by('reset').addEventListener('click',()=>{setPlaying(false);time=0;showTime();schedule();});
  by('time').addEventListener('input',()=>{setPlaying(false);time=Number(by('time').value);showTime();schedule();});
  by('sample').addEventListener('change',()=>{preset=normalizeVfxPreset(PRESETS[by('sample').value]);readControls();status('Đã nạp mẫu.');schedule();});
  for(const [id,key] of Object.entries(bindName))by(id).addEventListener(id==='seed'?'change':'input',()=>{
    const field=by(id), val=field.value;
    try{
      if(val==='')throw Error('Thông số không được bỏ trống.');
      preset=normalizeVfxPreset({...preset,[key]:id==='color'||id==='accent'?val:Number(val)});
      refreshLabels();status('');schedule();
    }catch(err){field.value=String(preset[key]);status(err.message,true);}
  });
  by('save').addEventListener('click',()=>{
    const src=new Blob([JSON.stringify(preset,null,2)+'\n'],{type:'application/json'});
    const url=URL.createObjectURL(src), a=document.createElement('a');
    a.href=url;a.download='AST-VFX-'+preset.style+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);status('Đã chuẩn bị tệp preset JSON.');
  });
  by('load').addEventListener('click',()=>by('file').click());
  by('file').addEventListener('change',async()=>{
    const file=by('file').files[0];by('file').value='';if(!file)return;
    try{
      if(file.size>limitBytes)throw Error('Preset phải nhỏ hơn hoặc bằng 16 KiB.');
      preset=normalizeVfxPreset(JSON.parse(await file.text()));
      readControls();status('Đã mở preset JSON.');schedule();
    }catch(err){status(err instanceof SyntaxError?'Tệp JSON không hợp lệ.':err.message,true);}
  });
  try {
    const T=await import('../../vendor/three/build/three.module.js');
    view=createPreview(T,by('canvas'),by('viewport'),positions,alpha,sizes,variations,schedule);
    by('badge').textContent='Three.js r'+T.REVISION+' · GLSL · WebGL2';
    by('canvas').addEventListener('webglcontextlost',()=>{by('badge').textContent='WebGL2 bị gián đoạn';setPlaying(false)});
    by('canvas').addEventListener('webglcontextrestored',()=>{by('badge').textContent='Three.js r'+T.REVISION+' · GLSL · WebGL2';schedule()});
  }catch(err){by('badge').textContent='Không mở được WebGL2';status('Trình duyệt không bật được cảnh 3D. Vẫn có thể sửa và lưu JSON.',true);}
  schedule();
}

function createPreview(T,canvas,wrap,positions,alpha,sizes,variations,schedule){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(1.75,globalThis.devicePixelRatio||1));
  renderer.setClearColor(0x07111b);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(31,1,.1,100);
  let theta=.25, elev=.25, prev=null, savedW=0,savedH=0;
  const target=new T.Vector3(0,1.45,0);
  canvas.addEventListener('pointerdown',event=>{if(event.button!==0)return;canvas.setPointerCapture(event.pointerId);prev=[event.clientX,event.clientY,event.pointerId];});
  canvas.addEventListener('pointermove',event=>{if(!prev||prev[2]!==event.pointerId)return;theta-=(event.clientX-prev[0])*.008;elev=Math.max(-.05,Math.min(1.15,elev+(event.clientY-prev[1])*.006));prev=[event.clientX,event.clientY,event.pointerId];schedule();});
  for(const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,()=>{prev=null;});
  const g=new T.BufferGeometry(), attrs={position:[positions,3],alpha:[alpha,1],size:[sizes,1],variation:[variations,1]};
  for(const [k,[a,n]] of Object.entries(attrs))g.setAttribute(k,new T.BufferAttribute(a,n).setUsage(T.DynamicDrawUsage));
  const mat=new T.ShaderMaterial({uniforms:{mainColor:{value:new T.Color()},coreColor:{value:new T.Color()},pixels:{value:renderer.getPixelRatio()},blossom:{value:0},phase:{value:0}},
    vertexShader:VS,fragmentShader:FS,transparent:true,depthWrite:false,blending:T.AdditiveBlending});
  const points=new T.Points(g,mat);points.frustumCulled=false;scene.add(points);
  const ground=new T.Mesh(new T.CircleGeometry(2.8,64),new T.MeshBasicMaterial({color:0x10242b}));
  ground.rotation.x=-Math.PI/2;ground.position.y=-.02;scene.add(ground);
  for(const [radius,color] of [[.4,0x2b6b69],[1.03,0x285657],[1.69,0x223d46],[2.74,0x254652]]){
    const pos=Array.from({length:128},(_,i)=>new T.Vector3(Math.cos(i*TAU/128)*radius,-.017,Math.sin(i*TAU/128)*radius));
    scene.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(pos),new T.LineBasicMaterial({color})));
  }
  const base=new T.Mesh(new T.CylinderGeometry(.17,.25,.23,18),new T.MeshBasicMaterial({color:0x306a69}));
  base.position.y=.1;scene.add(base);
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(schedule).observe(wrap);
  return {draw(count,p,t){
    const W=wrap.clientWidth,H=wrap.clientHeight;
    if(!W||!H||renderer.getContext().isContextLost())return;
    if(W!==savedW||H!==savedH){savedW=W;savedH=H;renderer.setSize(W,H,false);camera.aspect=W/H;camera.updateProjectionMatrix();}
    const d=Math.max(7.6,6.1/camera.aspect);
    camera.position.set(Math.cos(elev)*Math.sin(theta)*d,target.y+Math.sin(elev)*d,Math.cos(elev)*Math.cos(theta)*d);
    camera.lookAt(target);
    for(const k of Object.keys(attrs))g.attributes[k].needsUpdate=true;
    g.setDrawRange(0,count);
    mat.uniforms.mainColor.value.set(p.color);mat.uniforms.coreColor.value.set(p.accent);
    mat.uniforms.blossom.value=p.style==='blossom'?1:0;mat.uniforms.phase.value=t*TAU/PERIOD;
    renderer.render(scene,camera);
  }};
}
if(typeof document!=='undefined') mount();
