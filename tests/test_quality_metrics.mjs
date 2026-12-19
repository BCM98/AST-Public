import assert from 'node:assert/strict';
import test from 'node:test';
import {createMapFrameMeter,recommendMapTier,MAP_TIER_THRESHOLDS} from '../ui/map3d/quality-metrics.mjs';

const make=()=>{
 const render={calls:0,triangles:0,lines:0,points:0};
 return {domElement:{width:1280,height:720},info:{autoReset:true,reset(){Object.assign(render,{calls:0,triangles:0,lines:0,points:0});},render,memory:{geometries:2,textures:3}}};
};
const draw=(r,calls,triangles)=>{
 if(r.info.autoReset)r.info.reset();
 r.info.render.calls+=calls;r.info.render.triangles+=triangles;
};
const sample=(r,reflection=true)=>({reflection:()=>{if(reflection)draw(r,3,102);},screen:()=>draw(r,5,268)});
const makeClock=()=>{let t=0;return ()=>{const out=t;t+=8;return out;};};

test('actual disjoint and total counters, including offscreen pass; restores renderer option',()=>{
 const r=make(),m=createMapFrameMeter(r,{clock:makeClock()});
 const a=m.measure(sample(r),{frameTime:100,cadenceMode:'scheduled',cadenceMs:48,quality:'high',camera:'shore'});
 assert.equal(a.total.calls,8);assert.equal(a.total.triangles,370);
 assert.equal(a.reflection.calls,3);assert.equal(a.reflection.triangles,102);assert.equal(a.screen.calls,5);assert.equal(a.screen.triangles,268);
 assert.equal(a.draws,8);assert.equal(a.reflectionActive,true);assert.equal(a.drawingWidth,1280);
 assert.equal(a.geometries,2);assert.equal(a.textures,3);assert.equal(a.cpuSubmitP50Ms,8);
 assert.equal(a.sampleCount,1);assert.equal(a.cadenceMs,48);assert.equal(a.fps,null);assert.equal(r.info.autoReset,true);
 const b=m.measure(sample(r,false),{frameTime:163,cadenceMode:'scheduled',cadenceMs:48,quality:'high',camera:'shore'});
 assert.equal(b.reflection.calls,0);assert.equal(b.reflectionActive,false);
 assert.equal(b.total.calls,b.screen.calls);assert.equal(b.cadence.medianMs,63);assert.equal(b.fps,null);assert.equal(r.info.autoReset,true);
});

test('paused camera changes start a new sample window; draw interval not invented',()=>{
 const r=make(),m=createMapFrameMeter(r,{clock:makeClock(),limit:20});
 for(let i=0;i<30;i++)m.measure(sample(r),{frameTime:16.7*i,cadenceMode:'continuous',quality:'balanced',camera:'shore'});
 assert.equal(m.snapshot().samples,20);assert.equal(m.snapshot().cadence.samples,20);
 assert.equal(Math.round(m.snapshot().fps),60);
 const b=m.measure(sample(r),{frameTime:8000,paused:true,quality:'balanced',camera:'plan'});
 assert.equal(b.samples,1);assert.equal(b.cadence.samples,0);assert.equal(b.cadence.mode,'on-demand');assert.equal(b.fps,null);
 assert.equal(b.paused,true);
 m.clear();assert.equal(m.snapshot().samples,0);assert.equal(m.snapshot().draws,null);
});

test('counter restoration and missing-data behavior',()=>{
 const r=make(),m=createMapFrameMeter(r,{clock:makeClock()});
 r.info.autoReset=false;
 assert.throws(()=>m.measure({screen:()=>{throw Error('fixture');}}),/fixture/);
 assert.equal(r.info.autoReset,false);assert.equal(m.snapshot().samples,0);
 r.info=make().info;delete r.info.render.lines;
 const observed=m.measure(sample(r));
 assert.equal(observed.lines,0);assert.equal(r.info.autoReset,true);assert.equal(observed.fps,null);
 assert.throws(()=>m.measure({screen:async()=>{}}),/synchronous/);
 assert.equal(r.info.autoReset,true);
});

test('rule-based advice distinguishes insufficient, measured load and software; never score aesthetics',()=>{
 const thin={samples:2,quality:'high',p90Ms:2,draws:36,triangles:40000,drawingWidth:1280,drawingHeight:720};
 const steady={...thin,samples:MAP_TIER_THRESHOLDS.minSamples,cadence:{mode:'scheduled',samples:40,p90Ms:148}};
 assert.equal(recommendMapTier(thin).tier,null);
 assert.equal(recommendMapTier(steady,{webgl2:false}).tier,null);
 assert.equal(recommendMapTier(steady,{isSoftware:true}).tier,'low');
 assert.equal(recommendMapTier(steady,{preferEfficiency:true}).tier,'low');
 assert.equal(recommendMapTier(steady).tier,'high');
 assert.equal(recommendMapTier({...steady,quality:'balanced'}).tier,'balanced');
 assert.equal(recommendMapTier({...steady,p90Ms:28}).tier,'balanced');
 assert.equal(recommendMapTier({...steady,p90Ms:35}).tier,'low');
 assert.equal(recommendMapTier({...steady,p90Ms:18},{targetFps:60}).tier,'low');
 assert.equal(recommendMapTier({...steady,triangles:1_900_000}).tier,'low');
 assert.equal(recommendMapTier({...steady,drawingWidth:2560,drawingHeight:1440}).tier,'balanced');
 assert.equal(recommendMapTier({...steady,cadence:{...steady.cadence,mode:'continuous'}}).tier,'low');
 assert(!(Object.keys(recommendMapTier(steady)).includes('qualityScore')));
});

import * as Three from '../vendor/three/build/three.module.js';
import {createWater} from '../ui/map3d/quality-water.mjs';
function mirrorFixture(quality){
 const scene=new Three.Scene(),camera=new Three.PerspectiveCamera(48,1.5,.1,800);
 camera.position.set(10,5,30);camera.lookAt(0,0,0);
 const mock={isWebGLRenderer:true,xr:{enabled:false},shadowMap:{autoUpdate:true},
  getRenderTarget:()=>null,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getScissorTest:()=>false,
  getScissor(){},getViewport(){},setScissor(){},setViewport(){},setScissorTest(){},setRenderTarget(){},clear(){},render(s,c){assert.equal(s,scene);assert.equal(c.isPerspectiveCamera,true);}};
 const w=createWater(Three,{quality,scene,renderer:mock,plants:false,shoal:false});scene.add(w.group);return {w,camera};
}
test('static reflector reuses target on wave ticks; scene edits, camera transform, projection, and layer changes refresh even when paused',()=>{
 const {w,camera:c}=mirrorFixture('high');
 try{
  w.update(1,c,0);assert.equal(w.info.captures,1);assert.equal(w.surface.material.uniforms.mirrorReady.value,1);
  for(let i=1;i<=20;i++)w.update(1+i*.1,c,0);
  assert.equal(w.info.captures,1);assert.equal(w.surface.material.uniforms.seconds.value,3);
  w.update(3,c,1);assert.equal(w.info.captures,2);c.position.x+=1;w.update(3,c,1);assert.equal(w.info.captures,3);
  c.fov=53;c.updateProjectionMatrix();w.update(3,c,1);assert.equal(w.info.captures,4);
  c.layers.enable(3);w.update(3,c,1);assert.equal(w.info.captures,5);
  w.update(.5,c,1);assert.equal(w.info.captures,6);
 }finally{w.dispose();}
});
test('unversioned scenes retain cadence for dynamic meshes; switching modes refreshes and cheaper tiers never submit a mirror',()=>{
 const {w,camera:c}=mirrorFixture('high');try{
  w.update(1,c);w.update(1.01,c);assert.equal(w.info.captures,1);
  w.update(1.1,c);assert.equal(w.info.captures,2);
  w.update(1.1,c,2);w.update(2,c,2);assert.equal(w.info.captures,3);
  w.update(2,c);assert.equal(w.info.captures,4);
 }finally{w.dispose();}
 for(const quality of ['low','balanced']){
  const {w,camera}=mirrorFixture(quality);w.update(1,camera,0);w.update(2,camera,1);
  assert.equal(w.info.captures,0);w.dispose();
 }
});
