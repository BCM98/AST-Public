// AST garden foliage. Original seeded geometry and cutout textures; no downloaded assets.
const PI=Math.PI, TAU=PI*2;
function rand(n){let a=n>>>0;return()=>{a=(a+0x6D2B79F5)|0;let b=Math.imul(a^a>>>15,1|a);b=b+Math.imul(b^b>>>7,61|b)^b;return((b^b>>>14)>>>0)/4294967296;};}
function texture(T,bytes,s){const t=new T.DataTexture(bytes,s,s);t.colorSpace=T.SRGBColorSpace;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;t.anisotropy=4;return t;}
function bark(T){
 const s=128,b=new Uint8Array(s*s*4),r=rand(92525),f=Array.from({length:16},()=>r()*TAU);
 for(let y=0;y<s;y++)for(let x=0;x<s;x++){let u=x/s*TAU,v=y/s*TAU,w=u+.016*Math.sin(v*2+u*3)+.026*Math.sin(v+2*u);let g=.6*Math.sin(15*w+f[3])+.4*Math.sin(28*w+.1*Math.cos(v*3))+ .35*Math.sin(46*w+f[8])+.18*Math.cos(w*62+v)+.22*(r()-.5);
 let h=.9+.27*g-Math.max(0,g-.65)*.19;let i=4*(y*s+x);b[i]=168*h;b[i+1]=151*h;b[i+2]=143*h;b[i+3]=255;}
 const t=texture(T,b,s);t.wrapS=t.wrapT=T.RepeatWrapping;return t;
}
function atlas(T,pine,variant){
 const s=256,b=new Uint8Array(s*s*4),r=rand(4387+variant+79*pine);
 function ellipse(x,y,rx,ry,rot,col){const g=s/192;x*=g;y*=g;rx*=g;ry*=g;const c=Math.cos(rot),sn=Math.sin(rot),m=Math.max(rx,ry)+1,ix0=Math.max(0,Math.floor(x-m)),ix1=Math.min(s-1,Math.ceil(x+m)),iy0=Math.max(0,Math.floor(y-m)),iy1=Math.min(s-1,Math.ceil(y+m));
 for(let j=iy0;j<=iy1;j++)for(let i=ix0;i<=ix1;i++){let dx=i-x,dy=j-y,u=(dx*c+dy*sn)/rx,v=(-dx*sn+dy*c)/ry;if(u*u+v*v<=1){const k=4*(j*s+i);b[k]=col[0];b[k+1]=col[1];b[k+2]=col[2];b[k+3]=255;}}}
 function line(x0,y0,x1,y1,w,col){const d=Math.hypot(x1-x0,y1-y0);ellipse((x1+x0)/2,(y1+y0)/2,d/2+w,w,Math.atan2(y1-y0,x1-x0),col);}
 const buds=[],leaves=[];
 for(let stem=0;stem<4;stem++){const rootX=94+12*(r()-.5),rootY=2+3*r(),direction=(stem-1.5)*.39+(r()-.5)*.23,reach=(stem%2===0?111:139)+r()*38;
 let lastX=rootX,lastY=rootY;const n=12;
 for(let k=1;k<=n;k++){const t=k/n,a=direction+.13*Math.sin(t*3+stem),x=rootX+Math.sin(a)*reach*t,y=rootY+Math.cos(a)*reach*t;
 line(lastX,lastY,x,y,Math.max(.55,1.35*(1-t)),pine?[68,80,51]:[91,74,61]);lastX=x;lastY=y;
 if(k<2)continue;for(let side of [-1,1]){let sa=a+side*(.59+.29*r()),l=(13+29*Math.sin(PI*t))* (.66+.4*r()),ex=x+Math.sin(sa)*l,ey=y+Math.cos(sa)*l;
 line(x,y,ex,ey,.76,pine?[60,85,59]:[85,79,57]);
 for(let n=0;n<(pine?9:4);n++){let t1=(n+.5)/(pine?9:4),lx=x+(ex-x)*t1,ly=y+(ey-y)*t1;const j=(r()-.5)*2;
 if(pine){const ori=(sa+(n%2?1:-1)*(.5+.57*r())),ll=(6+7*r());const c=[[52,79,48],[56,88,52],[71,99,61],[72,100,58],[83,107,66],[59,85,54]][Math.floor(r()*6)];leaves.push([lx,ly,lx+Math.sin(ori)*ll,ly+Math.cos(ori)*ll,.67+r()*.42,c]);}
 else {if(r()<.54)leaves.push([lx,ly,1.4+r()*.9,3+r()*3,sa+side*1.2,[119+r()*36,130+r()*33,79+r()*29]]);if(r()<.89)buds.push([lx+j*1.6,ly+(r()-.3)*7,(1.35+r()*2.35)*(variant===1?.94:1)]);}
 }} }}
 for(const p of leaves) pine?line(...p):ellipse(...p);
 if(!pine){const palettes=variant===1?[[236,174,191],[223,147,173],[248,198,213],[238,162,184],[215,139,162],[242,162,183]]:[[245,209,204],[244,188,182],[252,221,209],[237,173,173],[252,227,215],[228,159,158]];
 for(const [x,y,z] of buds){let c=palettes[Math.floor(r()*palettes.length)],a=r()*TAU;for(let p=0;p<5;p++){const u=a+p*TAU/5;ellipse(x+Math.cos(u)*z*.55,y+Math.sin(u)*z*.55,z*.77,z*.65,u,c);}
 ellipse(x,y,z*.27,z*.24,0,[215,157,92]);}}
 // Pad transparent texels with foliage hue so filtered/mipped alpha edges do not mix with black.
 const bleed=pine?[75,102,61]:(variant===1?[242,180,202]:[248,199,214]);
 for(let i=0;i<b.length;i+=4)if(b[i+3]===0){b[i]=bleed[0];b[i+1]=bleed[1];b[i+2]=bleed[2];}
 return texture(T,b,s);
}
function bentCard(T){const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute([-.17,0,.045, .17,0,.045,-.52,.48,-.04, .52,.48,-.04,-.29,1.02,.075,.29,1.02,.075],3));geo.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,.48,1,.48,0,1,1,1],2));geo.setIndex([0,1,2,1,3,2,2,3,4,3,5,4]);geo.computeVertexNormals();return geo;}
function corolla(T){const p=[],idx=[],uv=[];for(let j=0;j<5;j++){const a=TAU*j/5,b=a-.43,c=a+.43;const i=p.length/3;p.push(0,0,0, Math.cos(b)*.82,.29,Math.sin(b)*.82,Math.cos(a)*1.08,.24,Math.sin(a)*1.08,Math.cos(c)*.82,.29,Math.sin(c)*.82);idx.push(i,i+2,i+1,i,i+3,i+2);}const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;}
function foliageLeaf(T){
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,-.32,.34,.045,0,.44,.103,.35,.36,.017,-.24,.63,-.015,.22,.66,.012,0,1,.03],3));
 g.setIndex([0,2,1,0,3,2,1,2,4,2,3,5,2,5,4,4,5,6]);g.computeVertexNormals();return g;
}
export function createFoliage(T,{trees=[],seed=1,quality='high'}={}){
 // Five opaque/alpha instance batches + a single swept wood mesh for the entire grove.
 const high=quality==='high', group=new T.Group();group.name='AST Garden | Flowering cherries and pines';const pos=[],uv=[],colors=[],idx=[],sprays=[[],[],[]],flowers=[],leaflets=[],obj=new T.Object3D(),pcol=new T.Color(),V=(x,y,z)=>new T.Vector3(x,y,z),resources=[];
 const branchColors=[new T.Color(0x897364),new T.Color(0x9a8170),new T.Color(0x786456),new T.Color(0x9b8c72)];
 const shoots=[0x7a8e52,0x879451,0x95a467,0x738554,0xacad6d,0x8c936b];
 const blossoms=[0xf6cfcb,0xeaa4a1,0xf5baba,0xfad7cc,0xe98e9d,0xf2afb3,0xe6afaf,0xf9e0d2,0xcf8f8f];
 const cherryTint=[0xfff4eb,0xfffff2,0xf7ebdc,0xfce4e7,0xf0dbda,0xffe9ec];
 const pineTint=[0x819560,0xacba82,0x8aa977,0x9db983,0xc1c58b,0x92aa68];
 const pick=(a,r)=>a[Math.floor(r()*a.length)];
 function sweep(path,r1,r2,rng,n){
  const first=pos.length/3,phi=rng()*TAU,tint=pick(branchColors,rng),phase=rng()*TAU;let ref;
  for(let j=0;j<path.length;j++){
   const u=j/(path.length-1),rad=r2+(r1-r2)*(1-u)**1.15,dir=path[Math.min(j+1,path.length-1)].clone().sub(path[Math.max(0,j-1)]).normalize();
   if(j===0)ref=(Math.abs(dir.y)<.8?V(0,1,0):V(0,0,1)).cross(dir).normalize();
   else {ref.sub(dir.clone().multiplyScalar(ref.dot(dir)));if(ref.lengthSq()<1e-8)ref=(Math.abs(dir.y)<.8?V(0,1,0):V(0,0,1)).cross(dir);ref.normalize();}
   const ref2=new T.Vector3().crossVectors(dir,ref).normalize();
   for(let k=0;k<=n;k++){
    const a=k/n*TAU+phi,m=rad*(1+.15*Math.sin(a*3+phase+.7*u)+.07*Math.cos(a*5+u)+.06*Math.sin(16*u+phase)*Math.sin(a*2));const P=path[j].clone().addScaledVector(ref,m*Math.cos(a)).addScaledVector(ref2,m*Math.sin(a));pos.push(P.x,P.y,P.z);uv.push(k/n*(n>6?1.5:.8)+.085*u*Math.sin(phase),u*(n>6?2.5:1.4));
    const shade=.92+.10*Math.sin(a*3+phase+u)+.14*u;pcol.copy(tint).multiplyScalar(shade);colors.push(pcol.r,pcol.g,pcol.b);
    if(j&&k){let d=first+j*(n+1)+k;idx.push(d-n-2,d-n-1,d,d-n-2,d,d-1);}
   }
  }
 }
 function transform(at,eul,size){obj.position.copy(at);obj.rotation.set(...eul);obj.scale.set(...size);obj.updateMatrix();return obj.matrix.clone();}
 function fork(a,b,r0,r1,r,amount,joints,wide=false){
  const bend=V((r()-.5)*amount,(r()-.28)*amount*.63,(r()-.5)*amount),bend2=V((r()-.5)*amount*.65,(r()-.5)*amount*.24,(r()-.5)*amount*.7),p=[];
  for(let i=0;i<=joints;i++){const f=i/joints;p.push(a.clone().lerp(b,f).addScaledVector(bend,Math.sin(f*PI)).addScaledVector(bend2,Math.sin(f*TAU)));}
  sweep(p,r0,r1,r,wide?13:r0>.13?9:r0>.025?6:4);return p;
 }
 function vector(a,len,pitch){return V(Math.sin(a)*Math.cos(pitch)*len,Math.sin(pitch)*len,Math.cos(a)*Math.cos(pitch)*len);}
 function needlePad(at,h,az,r,detail,count){
  for(let k=0;k<count;k++){
   const ph=az+(k-(count-1)*.5)*(.91+.27*r()),up=(r()-.5)*h*.35;
   const xyz=at.clone().add(V(Math.sin(ph)*h*.12,up,Math.cos(ph)*h*.12));const sz=h*(.72+.45*r());
   const tilt=.98+r()*.65+(k===count-1?-.38:0);
   sprays[2].push([transform(xyz,[tilt,ph,sideBend(r), 'YXZ'],[sz*(detail==='far'?1.47:1.29),sz,sz]),pick(pineTint,r)]);
  }
 }
 function sideBend(r){return (r()-.5)*.78;}
 function blossomsNear(origin,tip,h,r,cultivar,detail){
  const ph=r()*TAU, d=tip.clone().sub(origin).normalize(),center=origin.clone().lerp(tip,.67),n=detail==='hero'?9:detail==='near'?6:0;
  for(let j=0;j<n;j++){
   // Place micro-flowers along each fine twig, leaving dark holes between sprays.
   const s=j/(n-1),a=ph+j*2.39,ds=h*(.008+r()*.017)*(1-.55*s),p=origin.clone().lerp(tip,.24+.76*s).add(V(Math.sin(a)*ds,(r()-.37)*ds,Math.cos(a)*ds));
   const size=h*(.0037+.0041*r()),tilt=(r()-.5)*2.2;
   flowers.push([transform(p,[tilt,a,sideBend(r),'YXZ'],[size,size*(.6+.45*r()),size]),pick(blossoms,r)]);
   if((j%3===0||r()<.17)&&r()<.72){const ls=h*(.009+.009*r());leaflets.push([transform(p.clone().addScaledVector(d,-ls*.28),[.4+r()*1.2,a,sideBend(r),'YXZ'],[ls,ls*1.8,ls]),pick(shoots,r)]);}
  }
  // Supporting true mesh twigs form the spray heart; finer silhouettes are cutout sprigs.
  const count=detail==='hero'?4:3;
  for(let j=0;j<count;j++){
   const aa=ph+j*2.21+(r()-.5)*.51,ha=h*(.083+.081*r()),xyz=center.clone().add(V(Math.sin(aa)*ha*.22,(r()-.52)*ha*.34,Math.cos(aa)*ha*.22));
   const tilt=.11+r()*1.26+(j===0?.12:-.13),size=ha*(.76+r()*.4);
   sprays[cultivar].push([transform(xyz,[tilt,aa,sideBend(r),'YXZ'],[size*(.78+.65*r()),size*(.89+.29*r()),size]),pick(cherryTint,r)]);
  }
 }
 let ci=0,pi=0,twigs=0;const counts={hero:0,near:0,far:0};
 for(let ti=0;ti<Math.min(trees.length,160);ti++){
  const tr=trees[ti];if(!tr||typeof tr!=='object')continue;
  const h=Math.max(.4,Math.min(25,Number(tr.height??6))),x=Number(tr.x),z=Number(tr.z),y=Number(tr.y??0);if(![x,y,z,h].every(Number.isFinite))continue;
  const s=(Number(tr.seed??seed+ti*911)>>>0),rnd=rand(s+2459),spr=rand(s+6353890),pine=tr.type==='pine',root=V(x,y-.02,z),az=rnd()*TAU;
  const detail=tr.detail==='far'||!high?'far':tr.detail==='hero'?'hero':'near';counts[detail]++;
  const w=h*(pine?.035:.045)*(1+rnd()*.2),crownLean=(rnd()-.5)*.36,crownBias=.85+.29*rnd();
  const roots=detail==='far'?4:5+Math.floor(rnd()*3);
  for(let k=0;k<roots;k++){
   const a=az+(k+(rnd()-.5)*.5)*TAU/roots,L=w*(2.1+2.9*rnd());fork(root.clone().add(V(0,w*(.29+.59*rnd()),0)),root.clone().add(V(Math.cos(a)*L,.015-.026*rnd(),Math.sin(a)*L)),w*(.20+.40*rnd()),w*.045,rnd,w*1.7,3);
  }
  if(!pine){
   ci++;
   // Twisted single and sometimes forked lead, sharing grounded root with subordinate scaffold limbs.
   const lean=V(Math.cos(az)*h*(.09+rnd()*.08),0,Math.sin(az)*h*(.08+rnd()*.06)),bend=V(-lean.z,0,lean.x).multiplyScalar(.64+crownBias*.22),spine=[];
   const count=detail==='hero'?10:detail==='near'?8:6;
   for(let k=0;k<=count;k++){const u=k/count;spine.push(root.clone().addScaledVector(lean,u**1.7).addScaledVector(bend,Math.sin(PI*u)*(.55-.82*u)).add(V(0,h*.785*u,0)));}
   sweep(spine,w*1.56,w*.064,rnd,detail==='hero'?14:10);
   const leafBias=.24+rnd()*.57,azBias=az+(rnd()-.5)*.7;
   function lastTips(start,prev,a,rad,bias){
    const ct=detail==='far'?2:detail==='hero'?4:3;
    for(let j=0;j<ct;j++){
     if(j>1&&spr()<.12)continue;
     const launch=prev.clone().lerp(start,.45+.52*spr()),theta=a+(j-(ct-1)*.5)*(.57+.34*spr())+(spr()-.5)*.34;
     const t=launch.clone().add(vector(theta,h*(.025+.067*spr()),Math.min(1.38,.26+bias*.15+spr()*.87)));
     if(detail!=='far'||j===0){fork(launch,t,Math.max(.004,rad*(.18+.28*spr())),.0026,rnd,h*.027,detail==='hero'?4:2);twigs++;}
     blossomsNear(launch,t,h,spr,spr()<leafBias?1:0,detail);
    }
   }
   function split(start,a,len,pitch,level,radius,boost){
    const b=start.clone().add(vector(a,len,pitch));const trace=fork(start,b,radius,radius*(level===0?.38:.50),rnd,h*(.038+.046*level),level>0?detail==='far'?4:6:3,level>=2&&detail==='hero');
    if(level===0){lastTips(b,trace[1],a,radius,boost);return;}
    // Fill between tips on only some penultimate branches to leave clear canopy gaps.
    if(level===1&&spr()<.86){
     const ct=detail==='far'?1:2;
     for(let j=0;j<ct;j++){
      const g=trace[trace.length-(j===0?2:3)],aa=a+(j===0?-1:1)*(.8+.50*spr());
      const t=g.clone().add(vector(aa,h*(.065+.066*spr()),.27+.81*spr()));
      fork(g,t,Math.max(.006,radius*.31),.0027,rnd,h*.042,detail==='hero'?3:2);twigs++;
      blossomsNear(g,t,h,spr,spr()<leafBias?1:0,detail);
     }
    }
    const n=(level===2&&rnd()<.58)?3:2;
    for(let i=0;i<n;i++){
     const sign=i===0?-1:i===1?1:0, ph=a+sign*(.41+rnd()*.74)+(rnd()-.5)*.37, off=i===0&&rnd()<.25?trace[trace.length-2]:b;
     const slope=Math.min(1.29,Math.max(.12,pitch*.42+.18+.55*rnd()+(i===2?.15:0)));
     split(off,ph,len*(.48+.30*rnd()),slope,level-1,radius*(.49+.14*rnd()),boost);
    }
   }
   // A low co-dominant fork changes width and negative-space rhythm, not just color.
   // Different seeds choose different low side, bend and arch height.
   const axis=azBias+(rnd()<.5?-1:1)*(1.02+.65*rnd()),knee=Math.max(1,Math.round(count*(.29+rnd()*.115)));
   const forkBase=spine[knee],forkTip=forkBase.clone().add(vector(axis,h*(.385+.11*rnd()),.43+.22*rnd()));
   const arch=fork(forkBase,forkTip,w*.83,w*.13,rnd,h*.18,detail==='hero'?10:7,true);
   split(arch[Math.round((arch.length-1)*.66)],axis-(.55+rnd()*.38),h*(.154+rnd()*.07),.22+rnd()*.39,detail==='far'?1:2,w*.39,.25);
   split(forkTip,axis+(.38+rnd()*.39),h*(.156+rnd()*.075),.35+rnd()*.34,detail==='far'?1:2,w*.27,.55);
   const arms=4+(rnd()>.42?1:0);
   for(let k=0;k<arms;k++){
    const knot=Math.min(count-1,Math.round(count*(.25+.59*k/(arms-1)+rnd()*.12))),theta=azBias+k*2.399+(rnd()-.5)*1.07+crownLean*k;
    const length=h*(.277+.142*rnd())*(1-.34*k/(arms-1))*crownBias;
    const elevated=k===arms-1;
    split(spine[knot],theta,length,elevated?1.16:(.27+.53*rnd()),detail==='far'?1:2,w*(.64-.20*k/(arms-1))*(.80+.28*rnd()),elevated?1:0);
   }
   lastTips(spine[count],spine[count-1],azBias+1.6,w*.10,1);
  }else{
   pi++;
   const levels=detail==='far'?5:7,spine=[root];
   for(let k=1;k<=levels;k++){const u=k/levels;spine.push(V(x+(Math.sin(az+k*.58)-Math.sin(az))*h*.078*u,y+h*u*.92,z+(Math.cos(az+k*.57)-Math.cos(az))*h*.052*u));}
   sweep(spine,w*1.55,w*.08,rnd,detail==='hero'?12:9);
   for(let k=1;k<levels;k++){
    const u=k/levels,p=spine[k],phase=az+k*2.399+(rnd()-.5)*.44,reach=h*(.40-.29*u),cnt=(k<levels-2?2:1)+(rnd()<.34?1:0);
    for(let j=0;j<cnt;j++){
     const theta=phase+j*TAU/cnt+(rnd()-.5)*.65, len=reach*(.75+.47*rnd()),b=p.clone().add(vector(theta,len,.035+rnd()*.35)),trace=fork(p,b,w*(.48-.32*u),w*.059,rnd,h*(.055+.09*(1-u)),5);
     const count=detail==='hero'?4:3;
     for(let m=0;m<count;m++){
      const side=m%2===0?-1:1,f=1+m/(count-1)*3,at=trace[Math.floor(f)],a=theta+side*(.37+.71*rnd()),t=at.clone().add(vector(a,h*(.085+.058*rnd())*(1-.22*u),.16+rnd()*.42));
      fork(at,t,w*.13,w*.022,rnd,h*.034,3);twigs++;
      needlePad(t,h*(.094+.043*spr())*(1-.15*u),a,spr,detail,detail==='hero'?5:4);
     }
     needlePad(b,h*.133,theta,spr,detail,3);
    }
   }
   needlePad(spine[levels],h*.11,az,spr,detail,detail==='far'?3:5);
  }
 }
 if(pos.length){
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();geo.computeBoundingSphere();
  const tx=bark(T),mat=new T.MeshStandardMaterial({map:tx,bumpMap:tx,bumpScale:.027,color:0xe0d4c5,vertexColors:true,roughness:.94,metalness:0,emissive:0x574232,emissiveIntensity:.13});
  const trunk=new T.Mesh(geo,mat);trunk.name='Gnarled trunks • roots, scaffold, secondary twigs';trunk.castShadow=trunk.receiveShadow=true;group.add(trunk);resources.push(geo,mat,tx);
 }
 for(let j=0;j<5;j++){
  const ar=j===4?leaflets:j===3?flowers:sprays[j];if(!ar.length)continue;
  const tx=j>=3?null:atlas(T,j===2,j);const material=new T.MeshLambertMaterial({color:0xffffff,side:T.DoubleSide,...(tx?{map:tx,emissiveMap:tx,alphaTest:.35}:{}),emissive:[0xffc5c1,0xffb5c5,0xc7edb0,0xa15f64,0x243b16][j],emissiveIntensity:[.23,.22,.31,.15,.20][j]});
  const geo=j===4?foliageLeaf(T):j===3?corolla(T):bentCard(T),mesh=new T.InstancedMesh(geo,material,ar.length);
  for(let k=0;k<ar.length;k++){mesh.setMatrixAt(k,ar[k][0]);mesh.setColorAt(k,pcol.setHex(ar[k][1]));}
  mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  mesh.name=['Branching petal sprigs • peach','Branching petal sprigs • rose','Asymmetric pine needle cloud pads','Five-petal corollas','Olive spring leaflets'][j];mesh.castShadow=j<3;mesh.receiveShadow=true;mesh.computeBoundingSphere();
  group.add(mesh);resources.push(mesh,geo,material);if(tx)resources.push(tx);
 }
 group.userData.metrics={cherries:ci,pines:pi,barkTriangles:idx.length/3,sprayCards:sprays.reduce((s,x)=>s+x.length,0),corollas:flowers.length,leaflets:leaflets.length,twigs,detail:counts,quality:high?'high':'balanced'};
 group.userData.dispose=()=>{for(const r of resources)r.dispose();group.clear();};
 return group;
}

const SECTOR_GROVES=Object.freeze({
 // Slots avoid the actual view axis, station center and worn paths; extend the near silhouette outward.
 lookout:[
  [-117,-129,6.8,'pine','hero'],[-130,-112,7.25,'cherry','hero'],
  [-153,-126,7.6,'cherry','near'],[-154,-146,9.4,'pine','near'],
  [-134,-149,6.6,'cherry','near'],[-161,-152,8.7,'pine','near'],
  [-147,-156,6.8,'pine','far'],[-126,-153,7.1,'cherry','far'],
 ],
 pass:[
  [116,-72,8.5,'pine','hero'],[101,-96,8.4,'pine','hero'],
  [132,-89,9.7,'pine','near'],[143,-104,8.3,'pine','near'],
  [119,-124,8.8,'pine','near'],[135,-142,8.1,'pine','near'],
  [156,-110,9.8,'pine','far'],[147,-148,7.3,'cherry','far'],
 ],
 wetland:[
  [-95,146,6.6,'cherry','hero'],[-117,173,5.8,'pine','hero'],
  [-176,169,6.2,'cherry','near'],[-189,166,7.1,'pine','near'],
  [-197,142,8.1,'pine','near'],[-156,103,6.9,'cherry','near'],
  [-101,113,7.4,'pine','far'],[-172,108,6.2,'cherry','far'],
 ],
 terrace:[
  [172,151,7.3,'cherry','hero'],[159,173,8.6,'pine','hero'],
  [140,160,6.1,'cherry','near'],[157,124,7.2,'cherry','near'],
  [126,152,7.9,'pine','near'],[136,174,7.4,'cherry','near'],
  [177,139,8.6,'pine','far'],[166,119,9,'pine','far'],
 ],
});
/** Sculpted reusable tree pockets for the 512 m destinations. Caller samples the actual terrain Y. */
export function makeSectorTrees({sector,seed=7401,density=1}={}){
 if(typeof sector!=='string'||!Object.hasOwn(SECTOR_GROVES,sector))return [];
 const rows=SECTOR_GROVES[sector],key=[...sector].reduce((a,c)=>Math.imul(31,a)+c.charCodeAt(0)|0,1);
 const root=Number.isInteger(seed)?seed>>>0:7401,r=rand(root^key),
 level=Number.isFinite(density)?Math.max(.45,Math.min(1.35,density)):1,count=Math.min(rows.length,Math.max(4,Math.round(level*6.4)));
 // Small fixed-range offsets preserve path/pond clearance instead of scattering across gameplay cells.
 const jitter=sector==='wetland'?.34:.58;
 return rows.slice(0,count).map(([x,z,height,type,detail],i)=>({x:+(x+(r()-.5)*2*jitter).toFixed(3),
  z:+(z+(r()-.5)*2*jitter).toFixed(3),height:+(height*(.91+r()*.17)).toFixed(3),
  type,detail,seed:(root+key+i*971)>>>0}));
}
