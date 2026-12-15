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
if(['rig','clip'].includes(mode))ensure(skinned>0 && bones.size>0 && maxWeightDrift<.01,'Thiếu rig');
const mixer=new THREE.AnimationMixer(gltf.scene);
let moving=0,expressions=0;
const clips=gltf.animations.map(clip=>{
 ensure(clip.duration>0 && clip.tracks.length && clip.validate(),'Clip hỏng');
 const action=mixer.clipAction(clip); action.play();
 mixer.setTime(0);gltf.scene.updateMatrixWorld(true);
 const pose=[];gltf.scene.traverse(o=>{if(o.isBone)pose.push(o.matrixWorld.clone())});
 mixer.setTime(clip.duration*.37);gltf.scene.updateMatrixWorld(true);
 let k=0,changed=false;
 gltf.scene.traverse(o=>{if(o.isBone){ensure(o.matrixWorld.elements.every(Number.isFinite),'Pose không hữu hạn'); if(!pose[k++].equals(o.matrixWorld))changed=true}});
 let morph=false;
 for(const track of clip.tracks){
   ensure(track.values.every(Number.isFinite) && track.times.every(Number.isFinite),'Dữ liệu clip lỗi');
   if(!track.name.includes('morphTargetInfluences'))continue;
   const channels=track.getValueSize();
   morph=track.values.some((v,i)=>Math.abs(v-track.values[i%channels])>1e-5)||morph;
 }
 if(morph)expressions++;
 action.stop();if(changed)moving++;
 return {name:clip.name,seconds:clip.duration,tracks:clip.tracks.length,changed,morph};
});
if(mode==='clip')ensure(clips.length>0 && moving>0,'Không có chuyển động');
const staticMorph=clips.filter(c=>!c.morph).map(c=>c.name);
const warnings=staticMorph.length ? ['Có '+staticMorph.length+' clip khuôn mặt không đổi trọng số, cần kiểm tra trước khi tích hợp']:[];
fs.writeFileSync(out,JSON.stringify({meshes,triangles,materials,textures,uvTriangles,degenerateUV,skinned,bones:[...bones],clips,moving,expressions,staticMorph,warnings,maxWeightDrift,three:THREE.REVISION,scope:'Dữ liệu 3D và pose, chưa render vật liệu'},null,2),{flag:'wx'});
