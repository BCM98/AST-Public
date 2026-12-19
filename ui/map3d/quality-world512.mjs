/** AST original outer landscape. World and height coordinates are in metres. No network or engine collision. */
export const WORLD512_EXTENT=Object.freeze({minX:-240,maxX:272,minZ:-240,maxZ:272,cellSize:8,cols:64,rows:64,chunkSize:32});
export const WORLD512_CORE=Object.freeze({minX:-46,maxX:81,minZ:-42,maxZ:59});
export const WORLD512_DESTINATIONS=Object.freeze({
 lookout:Object.freeze({x:-141,z:-133,title:'Vọng đài Sương Sơn'}),
 pass:Object.freeze({x:126,z:-111,title:'Đèo Tùng Bắc'}),
 wetland:Object.freeze({x:-105,z:145,title:'Đầm Lau Tây'}),
 terrace:Object.freeze({x:148,z:144,title:'Đồi Bậc Nam'}),
});
export const WORLD512_VIEWS=Object.freeze({
 overview:Object.freeze([[373,375,373],[16,1,16]]),
 plan:Object.freeze([[16,621,26],[16,0,16]]),
 lookout:Object.freeze([[-112,38,-116],[-145,17,-139]]),
 pass:Object.freeze([[105,30,-69],[137,13,-123]]),
 wetland:Object.freeze([[-106,13,159],[-146,.5,132]]),
 terrace:Object.freeze([[176,26,171],[142,7,143]]),
});
const E=WORLD512_EXTENT,C=WORLD512_CORE,D=WORLD512_DESTINATIONS,TWO_PI=Math.PI*2;
const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
const mix=(a,b,t)=>a+(b-a)*t, smooth=(a,b,x)=>{const q=clamp((x-a)/(b-a));return q*q*(3-2*q);};
const rng=s=>()=>{s=(Math.imul(1664525,s)+1013904223)>>>0;return s/4294967296;};
function hash(x,z,seed){let n=Math.imul(x+29,0x7feb352d)^Math.imul(z-11,0x9e3779b1)^seed;n=Math.imul(n^(n>>>16),0x846ca68b);return ((n^(n>>>16))>>>0)/4294967296;}
function noise(x,z,seed){
 const a=Math.floor(x),b=Math.floor(z),t=smooth(0,1,x-a),u=smooth(0,1,z-b);
 return mix(mix(hash(a,b,seed),hash(a+1,b,seed),t),mix(hash(a,b+1,seed),hash(a+1,b+1,seed),t),u);
}
const gaussian=(x,z,cx,cz,r,s)=>Math.exp(-(((x-cx)/r)**2+((z-cz)/s)**2));
const WET_LEVEL=-1.38;
function wetDistance(x,z,seed){
 const a=x+144,b=z-139;
 return Math.hypot((a+4*Math.sin(z*.08))/46,(b+3*Math.sin(x*.08))/32)+(noise(x*.055,z*.053,seed)-.5)*.18;
}
function ellipseHeight(x,z,seed){
 const broad=noise(.009*x,.01*z,seed),mid=noise(.027*x,.032*z,seed+71);
 const ridge=1-Math.abs(2*noise(.019*x,.027*z,seed+211)-1);
 const northern=smooth(-26,-185,z);
 const hillA=gaussian(x,z,-169,-174,70,58),hillB=gaussian(x,z,-214,-114,21,37);
 const hillC=gaussian(x,z,170,-151,50,51),hillD=gaussian(x,z,229,-102,30,31);
 const hillE=gaussian(x,z,216,154,53,66),hillF=gaussian(x,z,-185,218,44,38);
 const fold=(.26+.52*mid+.27*ridge);
 let y=1+5*(broad-.21)+2.7*(mid-.5)+1.1*(noise(.074*x,.087*z,seed+77)-.5);
 y+=northern*(4.1+11*ridge)+31*hillA*fold+18*hillB*fold+36*hillC*fold+17*hillD*fold+26*hillE*fold+12*hillF*fold;
 const cut=gaussian(x,z,129,-111,23,55);
 y-=13*cut*smooth(-26,-77,z); // north-eastern pass cuts a real valley, not a painted corridor
 const d=wetDistance(x,z,seed);
 y=mix(y,WET_LEVEL-2.15+4.48*smooth(.18,1.28,d),.93*(1-smooth(.9,1.6,d)));
 const terrace=Math.hypot((x-D.terrace.x)/31,(z-D.terrace.z)/29);
 if(terrace<1.38){
  const cuts=1.26*smooth(1,.77,terrace)+1.26*smooth(.74,.53,terrace)+1.26*smooth(.49,.25,terrace);
  y=mix(y,4.7+cuts+(noise(x*.075,z*.071,seed+90)-.5)*.22,1-smooth(.90,1.38,terrace));
 }
 return y;
}
function localBlend(x,z){
 const dx=Math.max(C.minX-x,0,x-C.maxX),dz=Math.max(C.minZ-z,0,z-C.maxZ);
 return Math.hypot(dx,dz);
}
/** Same deterministic height sampler used to build the mesh; core callback preserves the existing shoreline seam. */
export function sampleWorldHeight(x,z,{seed=1,terrainHeight}={}){
 if(!Number.isFinite(x)||!Number.isFinite(z))throw new TypeError('World coordinates must be finite.');
 const y=ellipseHeight(x,z,seed>>>0), d=localBlend(x,z);
 if(d>=19)return y;
 const v=typeof terrainHeight==='function'?terrainHeight(x,z):.54;
 return mix(Number.isFinite(v)?v:.54,y,smooth(0,19,d));
}
const control=Object.freeze([
 [[-46,-26],[-63,-39],[-81,-55],[-102,-60],[-108,-87],[-135,-101],[-141,-133]],
 [[54,-42],[72,-53],[92,-66],[104,-79],[123,-83],[126,-111],[151,-135],[178,-150]],
 [[-46,52],[-66,70],[-80,77],[-99,101],[-110,117],[-108,137],[-113,151],[-138,159],[-151,161],[-167,164],[-180,154]],
 [[75,59],[90,73],[100,88],[127,105],[130,121],[148,144],[153,162],[170,171],[187,172]],
 [[-141,-133],[-119,-148],[-83,-152],[-59,-130],[-35,-140],[-5,-144],[28,-127],[62,-135],[92,-131],[126,-111]],
 [[-171,157],[-183,175],[-153,204],[-127,213],[-102,201],[-72,195],[-45,202],[-13,208],[25,201],[59,187],[92,188],[113,170],[148,144]],
]);
const cat=(a,b,c,d,t)=>.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t);
function makeTrail(points){
 const out=[];
 for(let i=0;i<points.length-1;i++){
  const a=points[Math.max(0,i-1)],b=points[i],c=points[i+1],d=points[Math.min(points.length-1,i+2)],N=Math.max(3,Math.ceil(Math.hypot(c[0]-b[0],c[1]-b[1])/2.5));
  for(let j=0;j<N;j++){const t=j/N;out.push([cat(a[0],b[0],c[0],d[0],t),cat(a[1],b[1],c[1],d[1],t)]);}
 }
 return [...out,points.at(-1)];
}
export const WORLD512_TRAILS=Object.freeze(control.map(p=>Object.freeze(makeTrail(p).map(q=>Object.freeze(q)))));
const axis=(lo,hi,step,edges)=>{
 const a=[lo,hi,...edges.filter(n=>n>lo&&n<hi)];
 for(let x=lo+step;x<hi;x+=step)a.push(x);
 return [...new Set(a)].sort((x,y)=>x-y);
};
function cursor(a,x){
 for(let i=0;i<a.length-1;i++)if(x<=a[i+1])return i;
 return a.length-2;
}
const inCore=(x,z)=>x>C.minX&&x<C.maxX&&z>C.minZ&&z<C.maxZ;
function geom(T,positions,indices,colors,uv,normals){
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(positions,3));if(colors)g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 if(uv)g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);
 if(normals)g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));else g.computeVertexNormals();
 g.computeBoundingBox();g.computeBoundingSphere();return g;
}
function texture(T,seed){
 const n=128,data=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const a=hash(x,y,seed),b=.5+.5*Math.sin(x*.49+y*.31)*Math.sin(x*.17-y*.27);
  const p=(y*n+x)*4,g=Math.round(212+22*a+19*b);
  data.set([g,Math.min(255,g+1),Math.round(g*.96),255],p);
 }
 const t=new T.DataTexture(data,n,n,T.RGBAFormat);
 t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;
 t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=4;t.needsUpdate=true;return t;
}
export function createWorld512(T,{seed=1,quality='high',terrainHeight}={}){
 seed=seed>>>0;
 const hi=quality==='high',lo=quality==='low',step=hi?4:8, group=new T.Group(), land=new T.Group();
 group.name='AST World512 • Cảnh giới Đào Nguyên';land.name='Terrain chunks 32 m';group.add(land);
 const opts={seed,terrainHeight},h=(x,z)=>sampleWorldHeight(x,z,opts),rand=rng(seed^0x32784617);
 const Cg=new T.Color(),pale=new T.Color(0x829066),fern=new T.Color(0x53694d),nearColor=new T.Color(0x89936b),litter=new T.Color(0x6f6a50),stone=new T.Color(0x76786c),wet=new T.Color(0x535f51),high=new T.Color(0x647266);
 const ground=new T.MeshStandardMaterial({vertexColors:true,map:texture(T,seed),roughness:.99});
 const allAxesX=Array.from({length:16},(_,i)=>axis(E.minX+i*32,E.minX+(i+1)*32,step,[C.minX,C.maxX]));
 const allAxesZ=Array.from({length:16},(_,i)=>axis(E.minZ+i*32,E.minZ+(i+1)*32,step,[C.minZ,C.maxZ]));
 // Interpolate exactly the same quad split used in terrain geometry. Walkway trims cannot float over a lower LOD.
 function surface(x,z){
  if(inCore(x,z))return h(x,z);
  const A=allAxesX[clamp(Math.floor((x-E.minX)/32),0,15)],B=allAxesZ[clamp(Math.floor((z-E.minZ)/32),0,15)],i=cursor(A,x),j=cursor(B,z);
  const x0=A[i],x1=A[i+1],z0=B[j],z1=B[j+1],a=(x-x0)/(x1-x0),b=(z-z0)/(z1-z0);
  if(a+b<=1)return h(x0,z0)+(h(x1,z0)-h(x0,z0))*a+(h(x0,z1)-h(x0,z0))*b;
  return h(x1,z1)+(h(x0,z1)-h(x1,z1))*(1-a)+(h(x1,z0)-h(x1,z1))*(1-b);
 }
 let patches=0;
 for(let j=0;j<16;j++)for(let i=0;i<16;i++){
  const xs=allAxesX[i],zs=allAxesZ[j],W=xs.length, p=[],cv=[],uv=[],normal=[],idx=[];
  if(inCore((xs[0]+xs.at(-1))/2,(zs[0]+zs.at(-1))/2)&&xs[0]>=C.minX&&xs.at(-1)<=C.maxX&&zs[0]>=C.minZ&&zs.at(-1)<=C.maxZ)continue;
  for(const z of zs)for(const x of xs){
   const y=h(x,z),nx=h(x-.30,z)-h(x+.30,z),nz=h(x,z-.30)-h(x,z+.30),len=Math.hypot(nx,.60,nz);
   const variation=noise(x*.039,z*.037,seed+282),speck=noise(x*.149,z*.149,seed+911);
   Cg.copy(fern).lerp(pale,smooth(.05,.95,variation));
   Cg.lerp(litter,smooth(.44,.81,speck)*(.20+.45*(1-variation)));
   Cg.lerp(stone,smooth(.25,.62,Math.hypot(nx,nz))*smooth(10,29,y));
   Cg.lerp(wet,(1-smooth(.72,1.28,wetDistance(x,z,seed)))*.9).lerp(high,smooth(16,46,y)*.62);
   Cg.lerp(nearColor,(1-smooth(0,16,localBlend(x,z)))*.72).multiplyScalar(.92+speck*.09);
   p.push(x,y,z);cv.push(Cg.r,Cg.g,Cg.b);uv.push(x*.145,z*.145);normal.push(nx/len,.60/len,nz/len);
  }
  for(let rz=0;rz<zs.length-1;rz++)for(let rx=0;rx<xs.length-1;rx++){
   if(inCore((xs[rx]+xs[rx+1])/2,(zs[rz]+zs[rz+1])/2))continue;
   const k=rz*W+rx;idx.push(k,k+W,k+1,k+1,k+W,k+W+1);
  }
  if(idx.length){const mesh=new T.Mesh(geom(T,p,idx,cv,uv,normal),ground);mesh.name='Outer terrain '+i+'·'+j;mesh.receiveShadow=true;land.add(mesh);patches++;}
 }
 // Downward seam skirts remove slivers between independently tessellated local/outer terrain.
 const skirtP=[],skirtI=[],skirtC=[],skirtUV=[];
 for(const [A,B] of [[[C.minX,C.minZ],[C.maxX,C.minZ]],[[C.maxX,C.minZ],[C.maxX,C.maxZ]],[[C.maxX,C.maxZ],[C.minX,C.maxZ]],[[C.minX,C.maxZ],[C.minX,C.minZ]]]){
  const l=Math.ceil(Math.hypot(B[0]-A[0],B[1]-A[1])/2),base=skirtP.length/3;
  for(let i=0;i<=l;i++){
   const u=i/l,x=mix(A[0],B[0],u),z=mix(A[1],B[1],u),y=h(x,z);
   skirtP.push(x,y+.035,z,x,y-.22,z);skirtC.push(nearColor.r,nearColor.g,nearColor.b,nearColor.r*.71,nearColor.g*.71,nearColor.b*.71);skirtUV.push(x*.145,z*.145,x*.145,z*.145);
   if(i){const b=base+2*i;skirtI.push(b-2,b-1,b,b,b-1,b+1);}
  }
 }
 const skirt=new T.Mesh(geom(T,skirtP,skirtI,skirtC,skirtUV),ground);skirt.name='Terrain seam facing';land.add(skirt);
 const trailMat=new T.MeshStandardMaterial({vertexColors:true,roughness:.96,map:ground.map,polygonOffset:true,polygonOffsetFactor:-.8,polygonOffsetUnits:-.85});
 for(const [t,segment] of WORLD512_TRAILS.entries()){
  const p=[],cv=[],uv=[],ind=[];
  for(const [i,[x,z]] of segment.entries()){
   const a=segment[Math.max(0,i-1)],b=segment[Math.min(segment.length-1,i+1)],len=Math.hypot(b[0]-a[0],b[1]-a[1])||1;
   const n=[-(b[1]-a[1])/len,(b[0]-a[0])/len],width=(t<4?2.35:1.47)+.31*(noise(x*.1,z*.1,seed)-.45);
   for(const [j,c] of [-1,-.68,0,.68,1].entries()){
    const dx=x+n[0]*width*c,dz=z+n[1]*width*c,y=surface(dx,dz)+.031;
    p.push(dx,y,dz);uv.push(dx*.36,dz*.36);
    Cg.set(j===0||j===4?0x727d5e:j===2?0x98896b:0x988b73).multiplyScalar(.82+.24*noise(dx*.25,dz*.25,seed+2));cv.push(Cg.r,Cg.g,Cg.b);
    if(i&&j){const k=i*5+j;ind.push(k-6,k-1,k-5,k-5,k-1,k);}
   }
  }
  const m=new T.Mesh(geom(T,p,ind,cv,uv),trailMat);m.name='Worn walking path '+t;m.material.side=T.DoubleSide;m.receiveShadow=true;group.add(m);
 }
 const shared={timber:new T.MeshStandardMaterial({color:0xffffff,roughness:.93}),leaf:new T.MeshStandardMaterial({color:0xffffff,roughness:.88}),stone:new T.MeshStandardMaterial({color:0xffffff,roughness:.96}),plain:new T.MeshStandardMaterial({color:0xffffff,roughness:.97})};
 const batches={trunk:[],pine:[],canopy:[],boulder:[],box:[],reeds:[]};
 const geo={trunk:new T.CylinderGeometry(.135,.26,1,5),pine:new T.CylinderGeometry(.06,.75,1,6,1),canopy:new T.IcosahedronGeometry(1,1),boulder:new T.IcosahedronGeometry(1,0),box:new T.BoxGeometry(),reeds:new T.CylinderGeometry(.018,.045,1,4)};
 const add=(batch,x,y,z,sx,sy,sz,color,r=0,rx=0,rz=0)=>batches[batch].push([x,y,z,sx,sy,sz,color,r,rx,rz]);
 let backgroundTriangles=0;
 const backgroundLimit=hi?93_000:lo?20_000:42_000;
 const faceCount=g=>(g.index?.count??g.attributes.position.count)/3;
 function tree(x,z,pine,big=1,background=false){
  if(inCore(x,z)||localBlend(x,z)<3||x<E.minX+7||x>E.maxX-7||z<E.minZ+7||z>E.maxZ-7||wetDistance(x,z,seed)<1.00)return;
  const cost=faceCount(geo.trunk)+(pine?(lo?2:3)*faceCount(geo.pine):(lo?2:4)*faceCount(geo.canopy));
  if(background){if(backgroundTriangles+cost>backgroundLimit)return;backgroundTriangles+=cost;}
  const y=surface(x,z),H=(3.9+3.8*rand())*big,rot=rand()*TWO_PI;
  add('trunk',x,y+H*.40,z,H*.22,H*.8,H*.22,0x594a3b,rot);
  if(pine){
   for(let k=0;k<(lo?2:3);k++){const s=1-k*.22,off=(rand()-.5)*H*.12;
    add('pine',x+off,y+H*(.51+k*.17),z+off*.67,H*.34*s,H*.47,H*.38*s,[0x445f4e,0x4b6b51,0x5d7657][k],rot+k*.37,.04*k,-.06*k);
   }
  }else{
   for(let k=0;k<(lo?2:4);k++){const t=rot+k*TWO_PI/3,r=(.14+.08*rand())*H,s=(.20+.06*rand())*H;
    add('canopy',x+Math.cos(t)*r,y+H*(.70+.12*(k%2)),z+Math.sin(t)*r,s*1.23,s*.68,s,[0x778256,0x899062,0x746f55,0x88934e][k],t);
   }
  }
 }
 const forestCount=hi?900:lo?300:510;
 for(let k=0;k<forestCount;k++){
  const x=E.minX+7+498*rand(),z=E.minZ+7+498*rand(),n=noise(x*.025,z*.025,seed+556);
  if(n<.47||inCore(x,z))continue;
  if(WORLD512_TRAILS.some(s=>s.some(([u,v])=>(u-x)**2+(v-z)**2<11)))continue;
  tree(x,z,z<-53||n>.62,.64+.53*rand(),true);
 }
 for(let i=0;i<(lo?11:22);i++){
  const z=D.pass.z-30+i*2.8,x=D.pass.x+(i%2?1:-1)*(7+4*rand());tree(x,z,true,.95+.36*rand());
 }
 for(let k=0;k<(lo?58:112);k++){
  const w=(.2+.78*rand()),x=E.minX+8+496*rand(),z=E.minZ+8+496*rand();
  if(!inCore(x,z)&&localBlend(x,z)>4)add('boulder',x,surface(x,z)+w*.36,z,w*1.8,w*.71,w,0x788074,rand()*TWO_PI,.15*rand(),.2*rand());
 }
 // Northwest stone lookout: level floor, compact corner posts and waist-high ledge.
 {
  const {x,z}=D.lookout,y=surface(x,z)+.72;
  add('box',x,y-.27,z,10,.48,7.2,0x82806e);
  for(const d of [-1,1]){
   add('box',x+d*4.72,y+.40,z-.48,.32,.66,6.1,0x646354);
   for(const e of [-1,1]){
    add('box',x+d*4.64,y+.52,z+e*3.19,.67,1.13,.67,0x85806b);
    add('box',x+d*4.64,y+1.12,z+e*3.19,.82,.14,.82,0x615f53);
   }
  }
  add('box',x,y+.42,z-3.39,9,.68,.42,0x706f5f);
  for(let k=0;k<3;k++)add('box',x,surface(x,z+3.5+k*.42)+(.55-k*.16),z+3.5+k*.42,5,.30,.47,0x777966);
 }
 // Southwest: small local pond and reed clusters. Actual water sits above the recessed terrain.
 {
  const p=[],ind=[],Y=WET_LEVEL;
  for(let ring=0;ring<=3;ring++)for(let i=0;i<=72;i++){
   const a=i/72*TWO_PI,r=ring/3*(.775+.051*Math.sin(a*6)+.039*Math.cos(a*9));
   p.push(-144+46*r*Math.cos(a),Y,139+32*r*Math.sin(a));
   if(ring&&i){const j=ring*73+i;ind.push(j,j-1,j-74,j,j-74,j-73);}
  }
  const water=new T.Mesh(geom(T,p,ind),new T.MeshStandardMaterial({color:0x4a6d67,roughness:.52,metalness:.06,side:T.DoubleSide}));
  water.name='Western wetland water';group.add(water);
  for(let k=0;k<(lo?85:173);k++){
   const a=rand()*TWO_PI,r=.79+rand()*.15,x=-144+46*r*Math.cos(a),z=139+32*r*Math.sin(a),y=Math.max(Y,surface(x,z)),H=.42+rand()*.85;
   for(let j=0;j<(lo?2:3);j++)add('reeds',x+(rand()-.5)*.45,y+H*.52,z+(rand()-.5)*.45,1,H,1,[0x677a52,0x858a52,0x908a68][j],a,.12*rand(),.25*rand());
  }
  for(let i=0;i<10;i++){
   const x=D.wetland.x+i*.69,z=D.wetland.z+5.9,y=Math.max(Y+.24,surface(x,z)+.08);
   add('box',x,y,z,.67,.12,1.85,0x6f5b43);
  }
 }
 // Southeast: actual short dry-stone terrace walls, with open access from the path side.
 {
  const {x,z}=D.terrace;
  for(let j=0;j<3;j++){
   const R=7+j*5.3,N=10+j*4;
   for(let i=0;i<N;i++){
    const a=(i/N)*Math.PI*1.31-.40,xx=x+Math.cos(a)*R,zz=z+Math.sin(a)*R,y=surface(xx,zz);
    add('box',xx,y+.10,zz,Math.PI*1.3*R/N*.98,.46,.43,[0x84806e,0x777564,0x777a68][(i+j)%3],-a+Math.PI*.5);
   }
  }
  for(let j=0;j<5;j++)tree(x-16+j*5,z-14+rand()*3,false,.65);
 }
 const dummy=new T.Object3D(), tint=new T.Color();
 for(const [key,arr] of Object.entries(batches))if(arr.length){
  const material=key==='pine'||key==='canopy'||key==='reeds'?shared.leaf:key==='boulder'?shared.stone:key==='trunk'?shared.timber:shared.plain;
  const m=new T.InstancedMesh(geo[key],material,arr.length);m.name='Outer landscape / '+key;
  arr.forEach(([x,y,z,sx,sy,sz,c,ry,rx,rz],i)=>{
    dummy.position.set(x,y,z);dummy.scale.set(sx,sy,sz);dummy.rotation.set(rx,ry,rz);dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);m.setColorAt(i,tint.set(c));
  });
  m.castShadow=!lo&&key==='box';m.receiveShadow=!lo||key==='box';m.computeBoundingBox();m.computeBoundingSphere();group.add(m);
 }
 group.userData={feature:'ast.scene.world512/1',extent:WORLD512_EXTENT,core:WORLD512_CORE,seed,quality:hi?'high':lo?'low':'balanced',terrainChunks:patches,backgroundTriangles,visits:WORLD512_DESTINATIONS,terrainPhysics:'NOT_RUN',surface};
 return group;
}
