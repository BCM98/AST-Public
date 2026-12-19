/* Reusable, world-surface-clipped detail for AST's western wetland.
 * Call with the same terrain interpolation that generated the actual world mesh.
 * cull group by focus; group-visible updates are never read or rendered offscreen. */
import {createWater} from './quality-water.mjs';

export const WETLAND_BOUNDS=Object.freeze({xMin:-194,xMax:-93,zMin:102,zMax:175,surfaceY:-1.38});
const {xMin,xMax,zMin,zMax,surfaceY:Y}=WETLAND_BOUNDS, tau=2*Math.PI;
const rng=s=>{let x=s>>>0;return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;}};
function geometry(T,p,i,color=null,depth=null){
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(i);
 if(color)g.setAttribute('color',new T.Float32BufferAttribute(color,3));
 if(depth)g.setAttribute('bedDepth',new T.Float32BufferAttribute(depth,1));
 g.computeVertexNormals();g.computeBoundingSphere();return g;
}
function waterMesh(T,surface,step){
 const p=[],i=[],bed=[],n=Math.ceil((xMax-xMin)/step),m=Math.ceil((zMax-zMin)/step),q=[];
 for(let z=0;z<=m;z++)for(let x=0;x<=n;x++){
  const xx=xMin+(xMax-xMin)*x/n,zz=zMin+(zMax-zMin)*z/m;
  const d=Y-.012-surface(xx,zz);q.push([xx,zz,Number.isFinite(d)?d:-10]);
 }
 function triangle(a,b,c){
  const input=[a,b,c],poly=[];
  for(let k=0;k<3;k++){
   const u=input[k],v=input[(k+1)%3],ui=u[2]>0,vi=v[2]>0;
   if(ui)poly.push(u);
   if(ui!==vi){const f=u[2]/(u[2]-v[2]);poly.push([u[0]+(v[0]-u[0])*f,u[1]+(v[1]-u[1])*f,0]);}
  }
  const j=p.length/3;for(const [x,z,d] of poly){p.push(x,Y,z);bed.push(d+.012);}
  for(let k=1;k+1<poly.length;k++)i.push(j,j+k,j+k+1);
 }
 for(let z=0;z<m;z++)for(let x=0;x<n;x++){
  const j=z*(n+1)+x,a=q[j],b=q[j+1],c=q[j+n+1],d=q[j+n+2];triangle(a,c,b);triangle(b,c,d);
 }
 return geometry(T,p,i,null,bed);
}
function blades(T){
 const p=[],i=[],c=[];
 for(let j=0;j<10;j++){
  const a=j*tau*.381966,r=.025+.038*(j%4),h=.55+.11*(j%5),o=p.length/3;
  for(let l=0;l<5;l++){
   const t=l/4,bend=.30*t*t,w=.058*(1-t*.98)*(1-.31*t);
   for(const s of [-1,1]){
    p.push((r+bend)*Math.cos(a)+s*w*Math.sin(a),h*t-.068*t*t,(r+bend)*Math.sin(a)-s*w*Math.cos(a));
    c.push(.47+.36*t,.54+.43*t,.45+.23*t);
   }
   if(l<4){const k=o+l*2;i.push(k,k+2,k+1,k+1,k+2,k+3);}
  }
 }
 return geometry(T,p,i,c);
}
function leaf(T){
 const p=[],i=[],c=[],N=25,M=3;
 for(let j=0;j<=M;j++)for(let k=0;k<=N;k++){
  const a=.18+(tau-.39)*k/N,s=j/M,r=s*(1+.055*Math.cos(a*8)+.038*Math.sin(a*13));
  p.push(r*Math.cos(a),.07*s*s+.028*s*Math.sin(a*8),r*Math.sin(a));
  const v=.69+.25*Math.abs(Math.cos(4*a))**6;
  c.push(v*(.85+.10*s),v,v*.8);
  if(j<M&&k<N){const b=j*(N+1)+k;i.push(b,b+1,b+N+1,b+1,b+N+2,b+N+1);}
 }
 return geometry(T,p,i,c);
}
function petals(T){
 const p=[],i=[],c=[];
 for(let layer=0;layer<2;layer++)for(let k=0;k<(layer?6:9);k++){
  const a=k*tau/(layer?6:9)+layer*.39,N=5,M=4,o=p.length/3;
  for(let j=0;j<=N;j++)for(let l=0;l<=M;l++){
   const s=j/N,v=l/M*2-1,w=v*(.16-.034*layer)*Math.sin(Math.PI*s)**.65,r=.035+(.38-layer*.105)*s;
   p.push(r*Math.cos(a)-w*Math.sin(a),.03*layer+(.12+.065*layer)*s+.074*Math.sin(Math.PI*s)+.042*(1-v*v)*s,r*Math.sin(a)+w*Math.cos(a));
   c.push(.95, .70-.34*s+.08*layer,.66-.21*s);
   if(j<N&&l<M){const q=o+j*(M+1)+l;i.push(q,q+M+1,q+1,q+1,q+M+1,q+M+2);}
  }
 }
 return geometry(T,p,i,c);
}
export function createWetlandDetail(T,{scene,renderer,quality='high',seed=1,worldSurface}={}){
 if(typeof worldSurface!=='function')throw new TypeError('Wetland detail requires the actual terrain-surface sampler');
 const group=new T.Group();group.name='Western wetland: clipped optics and shore detail';
 const lo=quality==='low', hi=quality==='high', random=rng(seed^0x7301955), color=new T.Color(), stamp=new T.Object3D();
 const water=createWater(T,{...WETLAND_BOUNDS,scene,renderer,quality,seed,terrainHeight:worldSurface,plants:false,shoal:false,
    reflectionSize:640,reflectionRate:11,waveSpeed:.69,rippleStrength:.84,reflectionStrength:.92,shallowColor:'#548879',deepColor:'#244e4c'});
 const clipped=waterMesh(T,worldSurface,hi?1.15:lo?2.2:1.6);
 water.surface.geometry.dispose();water.surface.geometry=clipped;water.surface.name='Western wetland optical surface (terrain-clipped)';
 group.add(water.group);
 const bank=[],rush=[],cane=[],heads=[],pads=[],flowers=[],stems=[];
 function add(dst,x,y,z,sx,sy,sz,tint,rx=0,rz=0){
  stamp.position.set(x,y,z);stamp.rotation.set(rx,tau*random(),rz);stamp.scale.set(sx,sy,sz);stamp.updateMatrix();dst.push([stamp.matrix.clone(),tint]);
 }
 const stones=[0x54665e,0x69736b,0x818377,0x788774,0x626b60,0x8b8671];
 const green=[0x6b783f,0x92944d,0x567445,0x6e804c,0x88945e,0x7b8457];
 const choose=a=>a[Math.floor(random()*a.length)];
 // Sample real shore and shallow bed; clusters alternate wet rushes and natural gaps.
 for(let n=0;n<(hi?2400:lo?720:1450);n++){
  const a=random()*tau,rad=.46+.55*random(),x=-144+48*rad*Math.cos(a),z=139+34*rad*Math.sin(a),bottom=worldSurface(x,z),d=Y-bottom;
  if(!Number.isFinite(d)||d<-.58||d>1.24)continue;
  const field=.52+.30*Math.sin(x*.47+z*.24)+.18*Math.cos(x*.193-z*.37);
  if(field>.42&&d<.52&&random()<.72){
   const h=.32+random()**1.5*1.31,s=.38+.65*random(),base=Math.max(bottom,Y-.14);
   add(rush,x,base,z,s,h,s,choose(green),.24*(random()-.5),.24*(random()-.5));
   if(!lo&&random()<.22&&d<.38){
    const xx=x+.19*(random()-.5),zz=z+.25*(random()-.5),hh=h*(1+.45*random());
    add(cane,xx,base+hh*.5,zz,.014,hh,.014,0x83884c);
    add(heads,xx,base+hh*.98,zz,.034,.19+.065*random(),.034,0x6f5240);
   }
  }
  if(random()<.48&&d>-.35&&d<1.21){
   const s=.05+.52*random()**2.4+(random()<.09?.23:0);
   add(bank,x,bottom+s*.22,z,s*(.85+.65*random()),s*(.44+.68*random()),s*(.68+.56*random()),choose(stones),.45*(random()-.5),.49*(random()-.5));
  }
 }
 // The closer SE bank gets individually placed, offset lily clusters; no regular ring or planar card.
 for(let k=0;k<(hi?34:lo?13:22);k++){
  const local=k<16, a=local?(.08+1.52*(k/16)):(random()*tau), rr=.38+.38*random(),x=-144+49*rr*Math.cos(a),z=139+34*rr*Math.sin(a);
  const n=local?5+Math.floor(random()*8):3+Math.floor(random()*5);
  for(let j=0;j<n;j++){
   const ang=random()*tau,dist=1.8*Math.sqrt(random()),xx=x+dist*Math.cos(ang),zz=z+dist*Math.sin(ang),depth=Y-worldSurface(xx,zz);
   if(!(depth>.12&&depth<2.7))continue;
   const r=.17+.34*random(), yy=Y+.019+.025*random();
   add(pads,xx,yy,zz,r,1,r*(.79+.28*random()),choose([0x819749,0x718747,0x91a455,0x687f44]),.13*(random()-.5),.15*(random()-.5));
   if(j===2||(!lo&&j===6)){
    const s=.40+.64*random(),lift=.19+.39*random(),tint=choose([0xff8a9e,0xffadb6,0xffd1ba,0xf6c5b0]);
    add(flowers,xx+.08,yy+lift,zz,s,s,s,tint,.14*(random()-.5),.15*(random()-.5));
    add(stems,xx+.08,yy+lift*.48,zz,.012,lift+.10,.012,0x70874b);
   }
  }
 }
 function inst(geo,records,name,opts={}){
  if(!records.length){geo.dispose();return;}
  const mat=new T.MeshStandardMaterial({roughness:.91,...opts});
  const m=new T.InstancedMesh(geo,mat,records.length);m.name=name;
  records.forEach(([tr,c],ix)=>{m.setMatrixAt(ix,tr);m.setColorAt(ix,color.set(c));});
  m.computeBoundingSphere();m.receiveShadow=true;group.add(m);
 }
 inst(new T.DodecahedronGeometry(1,0),bank,'Wetland weathered stones and submerged cobbles');
 inst(blades(T),rush,'Bending clumps of shore rushes',{side:T.DoubleSide,vertexColors:true});
 inst(new T.CylinderGeometry(.74,1,1,4),cane,'Cattail stems');
 inst(new T.CapsuleGeometry(.5,.56,2,5),heads,'Cattail seed heads');
 inst(leaf(T),pads,'Ribbed floating leaves',{side:T.DoubleSide,vertexColors:true});
 inst(petals(T),flowers,'Wetland asymmetric blossoms',{side:T.DoubleSide,vertexColors:true});
 inst(new T.CylinderGeometry(.77,1,1,4),stems,'Aquatic blossom stems');
 const info={...water.info,bounds:WETLAND_BOUNDS,surfaceTriangles:clipped.index.count/3,
   stones:bank.length,rushClumps:rush.length,cattails:heads.length,pads:pads.length,blossoms:flowers.length};
 let closed=false;
 return {group,info,update(t,camera,sceneRevision){if(!closed&&group.visible){water.update(t,camera,sceneRevision);info.captures=water.info.captures;}},
   setParameters(p={}){if(!closed)water.setParameters(p);},
   dispose(){
    if(closed)return;closed=true;water.dispose();
    group.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();if(o.isInstancedMesh)o.dispose();}});group.removeFromParent();
   }};
}
