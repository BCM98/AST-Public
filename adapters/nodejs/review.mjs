// Đọc hình học trong bộ nhớ. Không tải texture, URI hoặc tài nguyên mạng.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const [, , file, moduleDir, mode, out]=process.argv;
const {GLTFLoader}=await import(pathToFileURL(path.join(moduleDir,'examples/jsm/loaders/GLTFLoader.js')));
const THREE=await import(pathToFileURL(path.join(moduleDir,'build/three.module.js')));
const buf=fs.readFileSync(file);
function ensure(test,reason){ if(!test) throw Error(reason); }
ensure(buf.readUInt32LE(0)===0x46546c67 && buf.readUInt32LE(4)===2 && buf.readUInt32LE(8)===buf.length,'Sai GLB');
const start=20,n=buf.readUInt32LE(12),bin=start+n;
const data=JSON.parse(buf.toString('utf8',start,bin));
ensure(buf.readUInt32LE(16)===0x4e4f534a && buf.readUInt32LE(bin+4)===0x004e4942 && bin+8+buf.readUInt32LE(bin)===buf.length,'Chunk không hợp lệ');
ensure(data.buffers.length===1 && !data.buffers[0].uri && !(data.images||[]).some(i=>i.uri),'GLB tham chiếu tệp ngoài');
for(const v of data.bufferViews)ensure(v.buffer===0 && (v.byteOffset||0)>=0 && (v.byteOffset||0)+v.byteLength<=data.buffers[0].byteLength,'Buffer vượt biên');
// GLTFLoader can normalize a zero-weight vertex. Inspect the original bytes first.
let rawSkinnedVertices=0,rawMaxWeightDrift=0;
function v4(id,kind){
 const a=data.accessors?.[id],v=data.bufferViews?.[a?.bufferView];
 const floats=a?.componentType===5126, width=({5121:1,5123:2,5126:4})[a?.componentType];
 ensure(a?.type==='VEC4'&&v&&width&&!a.sparse&&Number.isSafeInteger(a.count)&&a.count>0&&a.count<=1000000,'Unsupported skin accessor');
 ensure(kind==='joint' ? (!floats&&!a.normalized) : (floats&&!a.normalized || !floats&&a.normalized===true),'Invalid skin format');
 const base=a.byteOffset??0,off=v.byteOffset??0,stride=v.byteStride??4*width;
 ensure([base,off,stride,v.byteLength].every(Number.isSafeInteger)&&base>=0&&off>=0&&stride>=4*width&&stride<=252&&
        base+(a.count-1)*stride+4*width<=v.byteLength&&bin+8+off+v.byteLength<=buf.length,'Skin accessor outside buffer');
 return {count:a.count,get(i,k){const pos=bin+8+off+base+i*stride+k*width;
  const x=floats?buf.readFloatLE(pos):width===2?buf.readUInt16LE(pos):buf.readUInt8(pos);
  return a.normalized ? x/(width===2?65535:255) : x;
 }};
}
if(['rig','clip'].includes(mode)){
 for(const node of data.nodes||[]){
  if(node.skin===undefined)continue;
  const skin=data.skins?.[node.skin], mesh=data.meshes?.[node.mesh], joints=skin?.joints, nodes=data.nodes;
  ensure(Array.isArray(joints)&&joints.length>0&&new Set(joints).size===joints.length&&
         joints.every(i=>Number.isSafeInteger(i)&&i>=0&&i<nodes.length)&&mesh?.primitives?.length,'Invalid skin');
  for(const primitive of mesh.primitives){
   const a=primitive.attributes;
   ensure(a.JOINTS_1===undefined&&a.WEIGHTS_1===undefined,'Multiple weight sets are not supported');
   const ids=v4(a.JOINTS_0,'joint'),weights=v4(a.WEIGHTS_0,'weight');
   ensure(ids.count===weights.count&&ids.count===data.accessors?.[a.POSITION]?.count,'Skin vertex counts differ');
   rawSkinnedVertices+=ids.count;ensure(rawSkinnedVertices<=1500000,'Too many skinned vertices');
   for(let i=0;i<ids.count;i++){
    let total=0;
    for(let k=0;k<4;k++){
     const joint=ids.get(i,k),w=weights.get(i,k);
     ensure(Number.isFinite(w)&&w>=0&&w<=1&&joint<joints.length,'Invalid raw joint or weight');
     total+=w;
    }
    rawMaxWeightDrift=Math.max(rawMaxWeightDrift,Math.abs(total-1));
    ensure(Math.abs(total-1)<=0.012,'Raw skin weight sum does not equal 1');
   }
  }
 }
}
const textures=(data.textures||[]).length;
const materials=(data.materials||[]).map((m,i)=>m.name||String(i));
data.materials=materials.map(name=>({name}));delete data.images;delete data.textures;
const json=Buffer.from(JSON.stringify(data)),size=(json.length+3)&~3;
const copy=Buffer.alloc(20+size+buf.length-bin,32);
buf.copy(copy,0,0,20);copy.writeUInt32LE(copy.length,8);copy.writeUInt32LE(size,12);json.copy(copy,20);buf.copy(copy,20+size,bin);
const gltf=await new GLTFLoader().parseAsync(copy.buffer.slice(copy.byteOffset,copy.byteOffset+copy.length),'');
let meshes=0,triangles=0,skinned=0,maxWeightDrift=0,uvTriangles=0,degenerateUV=0;
const bones=new Set();
gltf.scene.traverse(o=>{
 if(!o.isMesh)return;
 meshes++;
 const g=o.geometry, a=g.attributes;
 ensure(a.position?.count>0 && a.position.array.every(Number.isFinite),'Đỉnh lỗi');
 if(g.index)ensure(g.index.array.every(v=>v<a.position.count),'Chỉ mục sai');
 const count=g.index?.count||a.position.count;
 ensure(count%3===0,'Triangle index count mismatch');
 triangles+=count/3;
 if(a.uv){
   ensure(a.uv.count===a.position.count&&a.uv.array.every(Number.isFinite),'Invalid UV buffer');
   for(let i=0;i<count;i+=3){
     const v=g.index?g.index.getX(i):i,w=g.index?g.index.getX(i+1):i+1,t=g.index?g.index.getX(i+2):i+2;
     const u=(a.uv.getX(w)-a.uv.getX(v))*(a.uv.getY(t)-a.uv.getY(v))-
             (a.uv.getY(w)-a.uv.getY(v))*(a.uv.getX(t)-a.uv.getX(v));
     uvTriangles++;if(Math.abs(u)<1e-11)degenerateUV++;
   }
 }
 if(!o.isSkinnedMesh)return;
 skinned++; o.skeleton.bones.forEach(b=>bones.add(b.name));
 ensure(a.skinWeight && a.skinIndex && a.skinWeight.count===a.position.count,'Thiếu skinning');
 for(let v=0;v<a.skinWeight.count;v++){
   let total=0;
   for(let j=0;j<4;j++){
     let w=a.skinWeight.getComponent(v,j);
     ensure(Number.isFinite(w) && w>=0 && (!w || a.skinIndex.getComponent(v,j)<o.skeleton.bones.length),'Trọng số lỗi');total+=w;
   }
   maxWeightDrift=Math.max(maxWeightDrift,Math.abs(total-1));
 }
});
ensure(meshes>0 && Number.isInteger(triangles) && triangles>0,'Không có hình học');
if(['rig','clip'].includes(mode))ensure(rawSkinnedVertices>0 && skinned>0 && bones.size>0 && maxWeightDrift<.01,'Thiếu rig');
const mixer=new THREE.AnimationMixer(gltf.scene);
const sceneBones=[], boneParents=new Set();
gltf.scene.traverse(o=>{
 if(!o.isBone)return;
 sceneBones.push(o);
 for(let parent=o;parent;parent=parent.parent)boneParents.add(parent);
});
function poseAt(time){
 mixer.setTime(time);gltf.scene.updateMatrixWorld(true);
 for(const bone of sceneBones)ensure(bone.matrixWorld.elements.every(Number.isFinite),'Pose không hữu hạn');
}
function motionTimes(tracks){
 const samples=new Set();
 for(const track of tracks){
  const {nodeName,propertyName}=THREE.PropertyBinding.parseTrackName(track.name);
  if(!['position','quaternion','scale'].includes(propertyName) ||
     !boneParents.has(THREE.PropertyBinding.findNode(gltf.scene,nodeName)))continue;
  const cubic=track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline===true;
  const stride=track.getValueSize(), width=cubic?stride/3:stride;
  const {times,values}=track;
  for(let i=1;i<times.length;i++){
   const before=(i-1)*stride, after=i*stride, valueOffset=cubic?width:0;
   let varies=false;
   for(let k=0;k<width;k++){
    if(values[before+valueOffset+k]!==values[after+valueOffset+k] ||
       (cubic&&(values[before+2*width+k]!==0 || values[after+k]!==0))){
     varies=true;
     break;
    }
   }
   if(!varies)continue;
   const t0=times[i-1], t1=times[i];
   samples.add(t0);samples.add(t1);
   // Equal endpoint values do not imply a constant glTF spline.
   // For a cubic segment, check two interior times as well as both keys.
   if(cubic){
    samples.add(t0+(t1-t0)/3);
    samples.add(t0+2*(t1-t0)/3);
   }else if(track.getInterpolation()!==THREE.InterpolateDiscrete){
    samples.add(t0+(t1-t0)/2);
   }
  }
 }
 return [...samples].sort((a,b)=>a-b);
}
// Roots of the derivative of a Hermite segment, in normalized segment time.
function cubicExtrema(a,b,c){
 if(a===0)return b===0?[]:[-c/b];
 const d=b*b-4*a*c;
 if(d<0)return [];
 if(d===0)return [-b/(2*a)];
 // Avoid cancellation for the smaller root.
 const q=-.5*(b+(b<0?-1:1)*Math.sqrt(d));
 return [q/a,c/q];
}
function morphChanged(track,binding){
 const cubic=track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline===true;
 const {times,values}=track;
 const stride=track.getValueSize(), width=cubic?stride/3:stride;
 const target=THREE.PropertyBinding.findNode(gltf.scene,binding.nodeName);
 ensure(Number.isSafeInteger(width) && width>0 && width===target?.morphTargetInfluences?.length,
        'Morph weight count does not match targets');
 const offset=cubic?width:0, epsilon=1e-5;
 let changed=false;
 for(let i=1;i<times.length;i++){
  const before=(i-1)*stride, after=i*stride, dt=times[i]-times[i-1];
  for(let k=0;k<width;k++){
   const first=values[offset+k], end=values[after+offset+k];
   if(Math.abs(end-first)>epsilon)changed=true;
   if(!cubic)continue; // LINEAR/STEP cannot exceed the keyframe range.
   const start=values[before+offset+k];
   // Only the preceding out tangent and following in tangent affect a segment.
   const out=values[before+2*width+k]*dt, incoming=values[after+k]*dt;
   if(out===0 && incoming===0)continue; // Monotone between its endpoints.
   const delta=end-start;
   const a=out+incoming-2*delta, b=3*delta-2*out-incoming;
   for(const u of cubicExtrema(3*a,2*b,out)){
    if(!(u>0 && u<1))continue;
    const value=Math.fround(start+u*(out+u*(b+u*a)));
    ensure(Number.isFinite(value),'Morph interpolation is not finite');
    if(Math.abs(value-first)>epsilon)changed=true;
   }
  }
 }
 return changed;
}
let moving=0,expressions=0;
const clips=gltf.animations.map(clip=>{
 ensure(Number.isFinite(clip.duration) && clip.duration>0 && clip.tracks.length && clip.validate(),'Clip hỏng');
 let morph=false;
 for(const track of clip.tracks){
   ensure(track.values.every(Number.isFinite) &&
          track.times.every((value,i,times)=>Number.isFinite(value) && value>=0 && (i===0 || value>times[i-1])),
          'Dữ liệu clip lỗi');
   const binding=THREE.PropertyBinding.parseTrackName(track.name);
   if(binding.propertyName==='morphTargetInfluences')morph=morphChanged(track,binding)||morph;
 }
 const action=mixer.clipAction(clip);
 // The last key is a real pose, not the first pose of a repeated loop.
 action.setLoop(THREE.LoopOnce,0);
 action.clampWhenFinished=true;
 action.play();
 let changed=false;
 try{
   poseAt(0);
   const initial=sceneBones.map(bone=>bone.matrixWorld.clone());
   for(const sample of motionTimes(clip.tracks)){
     if(sample===0)continue;
     poseAt(sample);
     if(sceneBones.some((bone,i)=>!initial[i].equals(bone.matrixWorld))){
      changed=true;
      break;
     }
   }
 }finally{action.stop()}
 if(morph)expressions++;
 if(changed)moving++;
 return {name:clip.name,seconds:clip.duration,tracks:clip.tracks.length,changed,morph};
});
if(mode==='clip')ensure(clips.length>0 && moving>0,'Không có chuyển động');
const staticMorph=clips.filter(c=>!c.morph).map(c=>c.name);
const warnings=(data.animations||[]).some(a=>a.channels?.some(c=>c.target?.path==='weights'))&&!expressions ? ['Morph tracks are present but no value changed.']:[];
fs.writeFileSync(out,JSON.stringify({meshes,triangles,materials,textures,uvTriangles,degenerateUV,skinned,bones:[...bones],clips,moving,expressions,staticMorph,warnings,maxWeightDrift,three:THREE.REVISION,rawSkinnedVertices,rawMaxWeightDrift,scope:'Dữ liệu 3D và pose; không chứng nhận rig, vật liệu, hay mô phỏng'},null,2),{flag:'wx'});
