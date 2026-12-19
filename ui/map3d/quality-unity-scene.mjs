// Convert selected live Three.js geometry to a portable, data-only Unity handoff.
// Coordinates are world XYZ in metres. Preserve source outward triangle indices.
import {Matrix4,Vector3} from '../../vendor/three/build/three.module.js';
import {validateWorldRecipe,routeForWorldRecipe,WORLD_ORIGIN_X,WORLD_ORIGIN_Z,WORLD_CELL_SIZE} from './quality-grid512.mjs';
import {packetZip} from '../production/unity.mjs';
const encoder=new TextEncoder(), M=12*1024*1024;
const json=o=>encoder.encode(JSON.stringify(o)+'\n');
const q=n=>Math.round(n*100000)/100000 || 0;
const layer=(name,color)=>({name,color,positions:[],indices:[]});
const A=new Vector3(), B=new Vector3(), C=new Vector3(), mat=new Matrix4(), gen=new Matrix4();
const append=(o,p)=>{const i=o.positions.length/3;o.positions.push(q(p.x),q(p.y),q(p.z));return i;};

function addMesh(mesh,out,accept=null,count=null){
 const g=mesh?.geometry,p=g?.getAttribute('position'),idx=g?.getIndex();
 if(!p||p.itemSize!==3)return;
 mesh.updateWorldMatrix(true,false);
 const index=(i)=>idx?idx.getX(i):i,N=idx?.count??p.count;
 const total=mesh.isInstancedMesh?Math.min(mesh.count,count??mesh.count):1;
 for(let m=0;m<total;m++){
  mat.copy(mesh.matrixWorld);
  if(mesh.isInstancedMesh){mesh.getMatrixAt(m,gen);mat.multiply(gen);}
  const remap=new Map(), trans=(v,i)=>v.fromBufferAttribute(p,i).applyMatrix4(mat);
  const put=(v,i)=>{if(!remap.has(i))remap.set(i,append(out,v));return remap.get(i);};
  for(let i=0;i<N;i+=3){
   const a=index(i),b=index(i+1),c=index(i+2);
   trans(A,a);trans(B,b);trans(C,c);
   if(accept&&!accept(A,B,C))continue;
   if(A.distanceToSquared(B)<1e-9||A.distanceToSquared(C)<1e-9||B.distanceToSquared(C)<1e-9)continue;
   out.indices.push(put(A,a),put(B,b),put(C,c));
  }
 }
}

// The shoreline sample uses the lake's actual surface height. Excluding whole
// intersecting faces is conservative: fewer wet-edge footholds, never a flat cap.
function dry(x,y,z,pondY,wetY){
 if(x>=-28&&x<=64&&z>=7.8&&z<=26.2&&y<=pondY+.055)return false;
 if(x>=-194&&x<=-94&&z>=104&&z<=174&&y<=wetY+.055)return false;
 return true;
}
function keepFace(a,b,c,pondY,wetY){
 const p=[[a.x,a.y,a.z],[b.x,b.y,b.z],[c.x,c.y,c.z],
  [(a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3,(a.z+b.z+c.z)/3]];
 return p.every(([x,y,z])=>dry(x,y,z,pondY,wetY));
}
function quad(o,a,b,c,d){
 const i=o.positions.length/3;
 for(const p of [a,b,c,d])o.positions.push(...p.map(q));
 o.indices.push(i,i+1,i+2,i,i+2,i+3);
}
function box(o,x0,y0,z0,x1,y1,z1){
 const a=[x0,y0,z0],b=[x1,y0,z0],c=[x1,y0,z1],d=[x0,y0,z1];
 const e=[x0,y1,z0],f=[x1,y1,z0],g=[x1,y1,z1],h=[x0,y1,z1];
 quad(o,a,b,c,d);quad(o,e,h,g,f);quad(o,a,e,f,b);quad(o,d,c,g,h);quad(o,a,d,h,e);quad(o,b,f,g,c);
}
const centre=([x,z])=>[WORLD_ORIGIN_X+(x+.5)*WORLD_CELL_SIZE,WORLD_ORIGIN_Z+(z+.5)*WORLD_CELL_SIZE];

// Highest supported point from the same mesh triangles delivered to the receiver.
// This is not a playability or NavMesh claim.
export function supportY(layers,x,z){
 let h=-Infinity;
 for(const {positions:p,indices:is} of layers){
  for(let i=0;i<is.length;i+=3){
   const a=is[i]*3,b=is[i+1]*3,c=is[i+2]*3,ax=p[a],az=p[a+2],bx=p[b],bz=p[b+2],cx=p[c],cz=p[c+2];
   if(x<Math.min(ax,bx,cx)||x>Math.max(ax,bx,cx)||z<Math.min(az,bz,cz)||z>Math.max(az,bz,cz))continue;
   const d=(bx-ax)*(cz-az)-(bz-az)*(cx-ax);
   const ny=-d, nx=(p[b+1]-p[a+1])*(cz-az)-(bz-az)*(p[c+1]-p[a+1]);
   const nz=(bx-ax)*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(cx-ax);
   if(ny<=1e-6||ny<.644*Math.hypot(nx,ny,nz))continue;
   const s=((x-ax)*(cz-az)-(z-az)*(cx-ax))/d,t=((bx-ax)*(z-az)-(bz-az)*(x-ax))/d;
   if(s>=-1e-6&&t>=-1e-6&&s+t<=1.000001)h=Math.max(h,p[a+1]*(1-s-t)+p[b+1]*s+p[c+1]*t);
  }
 }
 return Number.isFinite(h)?h:null;
}

export async function makeUnityScene({recipe,baseline,world,land,bridge,water,profile}){
 recipe=validateWorldRecipe(recipe);
 const terrain=layer('terrain',[.25,.35,.18]),renderBridge=layer('bridge',[.28,.14,.07]),
  props=layer('props',[.36,.37,.29]),renderWater=layer('water',[.14,.33,.31]),
  walk=layer('walkable-terrain',[0,0,0]),deck=layer('walkable-deck',[0,0,0]), walls=layer('walls',[.36,.37,.32]);
 const ground=land?.getObjectByName('Meadow, alluvial banks and submerged bed');
 const chunks=world?.getObjectByName('Terrain chunks 32 m');
 const pond=water?.surface, wet=world?.getObjectByName('Western wetland water');
 const dims=bridge?.userData.walkableDeck;
 if(!ground||!chunks||!dims||!pond||!wet)throw Error('Cảnh 512 m chưa đủ terrain, hồ và cầu để xuất Unity.');
 pond.updateWorldMatrix(true,false);
 const py=new Vector3().fromBufferAttribute(pond.geometry.getAttribute('position'),0).applyMatrix4(pond.matrixWorld).y,wy=wet.geometry.getAttribute('position').getY(0);
 const accept=(a,b,c)=>keepFace(a,b,c,py,wy);
 for(const m of [ground,...chunks.children.filter(m=>m.name.startsWith('Outer terrain '))]){
  addMesh(m,terrain);addMesh(m,walk,accept);
 }
 bridge.traverse(m=>{if(m.isMesh)addMesh(m,renderBridge);});
 for(const name of ['Outer landscape / boulder','Outer landscape / trunk','Outer landscape / box']){
  const m=world.getObjectByName(name);if(m)addMesh(m,props,null,120);
 }
 addMesh(pond,renderWater);addMesh(wet,renderWater);
 // Actual timber bridge deck footprint; thin collider plus entrance ramps.
 const [x0,y,z0]=dims.min,[x1,,z1]=dims.max,middle=(x0+x1)/2;
 quad(deck,[x0,y,z0],[x0,y,z1],[x1,y,z1],[x1,y,z0]);
 for(const anchor of [[z0,z0-1.65],[z1,z1+1.65]]){
  const [a,b]=anchor,lh=supportY([walk],x0,b),rh=supportY([walk],x1,b);
  if(lh===null||rh===null)continue;
  const start=[x0,y,a],end=[x1,y,a],l=[x0,lh-.025,b],r=[x1,rh-.025,b];
  if(a<b)quad(deck,start,l,r,end);else quad(deck,l,start,end,r);
 }
 const semantic=routeForWorldRecipe(recipe);
 function resolve(cell,strict=false){
  let [x,z]=centre(cell);
  if(x>=x0-1&&x<=x1+1&&z>=z0-3&&z<=z1+3)x=middle;
  const yy=supportY([walk,deck],x,z);
  if(yy===null&&strict)throw Error('Đặt điểm xuất phát/đích trên địa hình khô hoặc sàn cầu; nước không có collider.');
  return yy===null?null:[q(x),q(yy),q(z)];
 }
 function point(cell){return resolve([(cell.x-WORLD_ORIGIN_X)/8-.5,(cell.z-WORLD_ORIGIN_Z)/8-.5],true);}
 for(let row=0;row<64;row++)for(let col=0;col<64;col++){
  if(recipe.grid[row][col]!=='#')continue;
  const [x,z]=centre([col,row]), half=4, clipX=Math.min(x+half,x1)-Math.max(x-half,x0),clipZ=Math.min(z+half,z1)-Math.max(z-half,z0);
  // A wall across an edited playable bridge lane or a newly painted dry cell.
  if(clipX>0&&clipZ>0&&x>=x0-1&&x<=x1+1){
   box(walls,Math.max(x-half,x0),y,Math.max(z-half,z0),Math.min(x+half,x1),y+1.5,Math.min(z+half,z1));continue;
  }
  if(!baseline||baseline.grid[row]?.[col]==='#')continue;
  const hh=supportY([walk],x,z);if(hh!==null)box(walls,x-3.9,hh-.35,z-3.9,x+3.9,hh+1.5,z+3.9);
 }
 const layers=[terrain,renderBridge,props,renderWater,walk,deck,walls].filter(o=>o.indices.length);
 const scene={schema:'ast.unity.meshes/2',recipe,source:{style:'lotus-art/2',seed:profile.seed,quality:profile.quality},layers};
 const sceneBytes=json(scene);
 if(sceneBytes.length>M||layers.reduce((n,p)=>n+p.positions.length/3,0)>400000)throw Error('Mesh quá lớn; chuyển Cân bằng rồi thử lại.');
 const sceneSha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',sceneBytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const waypoints=semantic.path.map(c=>resolve(c));
 const route=waypoints.some(p=>p===null)?[]:waypoints.map(position=>({position}));
 const manifest={schema:'ast.unity.scene/2',id:'dao-nguyen-512-'+sceneSha256.slice(0,12),name:recipe.name,units:'m',axes:'x-east-y-up-z-south',
  winding:'ccw-right-handed',sceneFile:'scene.json',sceneSha256,spawn:point(semantic.start),goal:point(semantic.goal),
  route,controller:{speed:5,jumpSpeed:5,gravity:18,eyeHeight:1.65}};
 const files=[{name:'manifest.json',bytes:json(manifest)},{name:'scene.json',bytes:sceneBytes}];
 return {manifest,scene,files,zip:()=>packetZip(files)};
}
