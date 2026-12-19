/** Local-only AST Map frame counters. No GPU timer queries, device identifiers, storage or telemetry. */
export const MAP_TIER_THRESHOLDS=Object.freeze({
 minSamples:15, maxSamples:60, cpuHeadroomFraction:.55,
 largeFramePixels:3_000_000, heavyDraws:350, heavyTriangles:1_000_000,
 lowDraws:650, lowTriangles:1_800_000,
});
const MODES=['scheduled','continuous','on-demand'];
const TIERS=['low','balanced','high'];
const KEYS=['calls','triangles','lines','points'];
const count=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x:null;
const unit=x=>Number.isFinite(x)&&x>=0?x:null;
const percentile=(list,p)=>{
 if(!list.length)return null;
 const xs=list.slice().sort((a,b)=>a-b),index=(xs.length-1)*p,lo=Math.floor(index),hi=Math.ceil(index);
 return xs[lo]+(xs[hi]-xs[lo])*(index-lo);
};
const summarize=list=>({samples:list.length,medianMs:percentile(list,.5),p90Ms:percentile(list,.9)});
const read=info=>Object.fromEntries(KEYS.map(k=>[k,count(info.render[k])]));
const subtract=(a,b)=>Object.fromEntries(KEYS.map(k=>[k,a[k]!==null&&b[k]!==null&&a[k]>=b[k]?a[k]-b[k]:null]));
const empty=()=>Object.fromEntries(KEYS.map(k=>[k,null]));
const browserClock=()=>globalThis.performance.now();

/**
 * Frame counts from Three.js renderer.info. Pass handlers must be synchronous.
 * "screen" includes shadow work or other subpasses Three reports in render().
 * "reflection" includes only commands issued during the optional offscreen handler.
 * Count totals describe submitted primitives, not unique triangle geometry or GPU time.
 */
export function createMapFrameMeter(renderer,{clock=browserClock,limit=MAP_TIER_THRESHOLDS.maxSamples}={}) {
 if(!renderer?.info?.reset || typeof clock!=='function'||!Number.isInteger(limit)||limit<1||limit>240)
  throw new TypeError('Invalid AST frame meter options.');
 let context=null,last=null,prev=null,frames=[],cadence=[],inFrame=false;
 function clear(){context=null;last=null;prev=null;frames=[];cadence=[];}
 function record(buffer,val){buffer.push(val);if(buffer.length>limit)buffer.shift();}
 function measure({reflection,screen},meta={}) {
  if(typeof screen!=='function'||(reflection!==undefined&&typeof reflection!=='function'))
   throw new TypeError('Frame needs a synchronous screen handler.');
  if(inFrame)throw new Error('Nested AST frame meter.');
  // Read renderer.info again each frame: WebGLRenderer replaces it after context restore.
  const info=renderer.info,originalAuto=info.autoReset;
  const previousFrame=context;
  const next={
   quality:TIERS.includes(meta.quality)?meta.quality:null,
   camera:typeof meta.camera==='string'?meta.camera:null,
   cadenceMode:meta.paused===true?'on-demand':MODES.includes(meta.cadenceMode)?meta.cadenceMode:unit(meta.cadenceMs)!==null?'scheduled':'on-demand',
   cadenceMs:unit(meta.cadenceMs),paused:meta.paused===true,
   drawingWidth:count(renderer.domElement?.width),drawingHeight:count(renderer.domElement?.height),
   reflectionMode:typeof meta.reflectionMode==='string'?meta.reflectionMode:null,
   editor:meta.editor===true, routeVisible:meta.routeVisible===true,
  };
  const key=JSON.stringify(next);
  const start=clock();let baseline,offscreen,total,afterReflection,finished;
  inFrame=true;
  try{
   info.autoReset=false;
   info.reset();baseline=read(info);
   if(reflection){const result=reflection();if(typeof result?.then==='function')throw new TypeError('Reflection handler must be synchronous.');}
   afterReflection=read(info);offscreen=subtract(afterReflection,baseline);
   const result=screen();if(typeof result?.then==='function')throw new TypeError('Screen handler must be synchronous.');
   total=subtract(read(info),baseline);finished=clock();
  }finally{info.autoReset=originalAuto;inFrame=false;}
  if(!previousFrame||previousFrame.key!==key){frames=[];cadence=[];prev=null;}
  context={key,next};
  const elapsed=Number.isFinite(start)&&Number.isFinite(finished)?unit(finished-start):null;
  if(elapsed!==null&&meta.visible!==false) record(frames,elapsed);
  if(next.cadenceMode!=='on-demand'&&meta.visible!==false&&Number.isFinite(meta.frameTime)){
   if(prev!==null&&meta.frameTime>prev)record(cadence,meta.frameTime-prev);
   prev=meta.frameTime;
  }else prev=null;
  const screenStats=subtract(total,offscreen);
  last={...next,...total,screen:screenStats,reflection:offscreen,total,draws:total.calls,reflectionActive:offscreen.calls!==null&&offscreen.calls>0,
    reflectionDraws:offscreen.calls,reflectionTriangles:offscreen.triangles,screenDraws:screenStats.calls,screenTriangles:screenStats.triangles,
    geometries:count(info.memory?.geometries),textures:count(info.memory?.textures),cpuSubmitMs:elapsed};
  return snapshot();
 }
 function snapshot() {
  const cad=summarize(cadence), cadenceMode=last?.cadenceMode??'on-demand';
  // Scheduled frame counts are still useful; their rate divided by dt is deliberately not advertised as FPS.
  const displayFps=cadenceMode==='continuous'&&cad.samples>=MAP_TIER_THRESHOLDS.minSamples&&cad.medianMs>0?1000/cad.medianMs:null;
  const cpu=summarize(frames);
  return {
   ...cpu, sampleCount:cpu.samples,cpuSubmitP50Ms:cpu.medianMs,cpuSubmitP90Ms:cpu.p90Ms,fps:displayFps,timing:'renderer_cpu_submit',
   cadence:{...cad,fps:displayFps,mode:cadenceMode},
   ...(last??{...empty(),draws:null,reflectionActive:false,reflectionDraws:null,reflectionTriangles:null,screenDraws:null,screenTriangles:null,
    geometries:null,textures:null,cpuSubmitMs:null,drawingWidth:null,drawingHeight:null,quality:null,camera:null,reflectionMode:null,cadenceMs:null,paused:false,screen:empty(),reflection:empty(),total:empty()}),
  };
 }
 return {measure,snapshot,clear};
}

const VN=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1});
const fmt=x=>VN.format(x);

/** Rule-based conservative starting points, not a GPU benchmark or a realism/beauty score. */
export function recommendMapTier(metrics,settings={}) {
 const {webgl2=true,isSoftware=false,targetFps=30,preferEfficiency=false}=settings;
 const B=MAP_TIER_THRESHOLDS, target=targetFps===60?60:30, budget=1000/target;
 const result=(tier,reasons,confidence='normal')=>({tier,reasons,confidence});
 if(webgl2===false)return result(null,['Không có WebGL2: chưa thể đánh giá hoặc chạy cảnh 3D.'],'low');
 if(isSoftware===true)return result('low',['Đang dùng bộ dựng bằng CPU; nên giảm phản chiếu và mật độ vật thể.']);
 if(preferEfficiency===true)return result('low',['Ưu tiên tiết kiệm pin hoặc giảm tải: bắt đầu với mức Nhẹ.']);
 const m=metrics??{}, heavy=(m.draws>=B.heavyDraws||m.triangles>=B.heavyTriangles),
  extreme=(m.draws>=B.lowDraws||m.triangles>=B.lowTriangles),
  large=m.drawingWidth*m.drawingHeight>=B.largeFramePixels;
 const enough=Number.isInteger(m.samples)&&m.samples>=B.minSamples, measured=unit(m.p90Ms);
 if(!enough||measured===null)
  return result(null,extreme?['Khung hiện tại có nhiều lệnh vẽ hoặc tam giác. Chưa đủ mẫu để khuyến nghị theo thời gian.']
   :['Chưa đủ '+B.minSamples+' mẫu thời gian tại góc nhìn này.'],'low');
 const c=m.cadence;
 const missedCadence=c?.mode==='continuous'&&c.samples>=B.minSamples&&Number.isFinite(c.p90Ms)&&c.p90Ms>budget*1.35;
 if(missedCadence||measured>budget||extreme)
  return result('low',[missedCadence?'Nhịp khung hình quan sát chậm hơn mục tiêu trong vòng dựng liên tục.'
   :measured>budget?'90% khung có thời gian CPU gửi lệnh vẽ ≤ '+fmt(measured)+' ms, mức này vượt ngân sách '+fmt(budget)+' ms.'
   :'Khung hiện tại vượt ngưỡng thử Nhẹ: '+fmt(B.lowDraws)+' lệnh vẽ hoặc '+fmt(B.lowTriangles)+' tam giác.']);
 if(heavy||large||measured>budget*B.cpuHeadroomFraction)
  return result('balanced',[large?'Bộ đệm ảnh hiện trên '+fmt(B.largeFramePixels)+' pixel; Cân bằng giảm tải nước và chi tiết cảnh.'
   :heavy?'Mức Cân bằng giảm tải khi khung vượt '+fmt(B.heavyDraws)+' lệnh vẽ hoặc '+fmt(B.heavyTriangles)+' tam giác.'
   :'Phần CPU gửi lệnh có p90 '+fmt(measured)+' ms; mức Cân bằng để lại dư địa cho phần dựng chưa đo trên GPU.']);
 if(m.quality==='high')return result('high',['Mức Cao tại góc này có p90 CPU '+fmt(measured)+' ms và không vượt ngưỡng lệnh vẽ. Không suy ra FPS GPU.']);
 return result('balanced',['Mức hiện tại còn dư địa CPU; có thể thử Cao để xem thêm chi tiết, rồi đo lại tại cùng góc nhìn.']);
}
