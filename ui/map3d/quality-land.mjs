/* Hồ Sen Đào Nguyên — deterministic land, shoreline, mountain and lotus geometry.
 * Local, generated assets. No scene-global fog, lighting or renderer mutations.
 * World coordinates are metres, +Y up. The bridge occupies x=18, z=8…26.
 */
const PI=Math.PI,TAU=2*PI;
const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v));
const smooth=(a,b,x)=>{let t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
function rand(seed){let s=(Number(seed)||1)>>>0;return ()=>{s=(Math.imul(1664525,s)+1013904223)>>>0;return s/4294967296;};}
function hash(x,z){let n=Math.imul(x|0,0x2c1b3c6d)^Math.imul(z|0,0x297a2d39);n=Math.imul(n^(n>>>16),0x34338a2d);return ((n^(n>>>15))>>>0)/4294967296;}
function noise(x,z){const ix=Math.floor(x),iz=Math.floor(z),u=smooth(0,1,x-ix),v=smooth(0,1,z-iz);
return (hash(ix,iz)*(1-u)+hash(ix+1,iz)*u)*(1-v)+(hash(ix,iz+1)*(1-u)+hash(ix+1,iz+1)*u)*v;}
function north(x){return 8+clamp(Math.abs(x-18)/6)*(.55+1.45*noise(x*.24,12)+.55*Math.sin(x*.38));}
function south(x){return 26-clamp(Math.abs(x-18)/6)*(.6+1.4*noise(x*.34,-5)+.55*Math.sin(x*.31));}
/** Negative at dry land, positive at depth; banks skirt the water plane entirely. */
function inside(x,z){return Math.min(z-north(x),south(x)-z,x+26,62-x);}
export function terrainHeight(x,z){const d=inside(x,z),edge=1-smooth(0,2.5,Math.abs(x-18)),path=edge*(1-smooth(3,14,Math.min(Math.abs(z-8),Math.abs(z-26))));
 const soft=.17*Math.sin(.33*x+.17*z)+.4*(noise(x*.19,z*.19)-.5);
 const ground=(.12+soft+smooth(4,26,-d)*(1.6*noise(x*.055,z*.055)+.4*Math.sin(.09*x)))*(1-.98*path);
 return ground*(1-smooth(-.4,2.2,d))-(2.1+.62*noise(x*.24,z*.24))*smooth(-.1,3.2,d);}
const C=(T,n)=>new T.Color(n);
function geometry(T,pos,col,ind,uv){let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));if(col)g.setAttribute('color',new T.Float32BufferAttribute(col,3));if(uv)g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(ind);g.computeVertexNormals();g.computeBoundingSphere();return g;}
function mesh(T,group,g,m,name){const o=new T.Mesh(g,m);o.name=name;o.receiveShadow=true;group.add(o);return o;}
function stamp(T,group,g,m,records,name,shadows=false){const b=group.userData.groundBounds;if(b)records=records.filter(r=>r[0]>=b[0]&&r[0]<b[2]&&r[2]>=b[1]&&r[2]<b[3]);if(!records.length)return;let obj=new T.InstancedMesh(g,m,records.length),t=new T.Object3D(),c=new T.Color();obj.name=name;
 records.forEach(([x,y,z,sx,sy,sz,ry,hue,rx=0,rz=0],i)=>{t.position.set(x,y,z);t.scale.set(sx,sy,sz);t.rotation.set(rx,ry,rz);t.updateMatrix();obj.setMatrixAt(i,t.matrix);if(hue!==null)obj.setColorAt(i,c.set(hue));});obj.receiveShadow=true;obj.castShadow=shadows;obj.computeBoundingSphere();group.add(obj);return obj;}
function grassMap(T,rng){let size=128,a=new Uint8Array(size*size*4);for(let z=0;z<size;z++)for(let x=0;x<size;x++){let h=(rng()-.5)*.12+.09*Math.sin(x*.87+z*.074)*Math.sin(x*.17-z*.25);let i=4*(z*size+x);a[i]=clamp(.86+h)*255;a[i+1]=clamp(.9+h)*255;a[i+2]=clamp(.76+h)*255;a[i+3]=255;}
 let tex=new T.DataTexture(a,size,size);tex.colorSpace=T.SRGBColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.needsUpdate=true;return tex;}
function addGround(T,group,rng,low){const [xmin,zmin,xmax,zmax]=group.userData.groundBounds??[-46,-42,81,59];let n=low?76:134,m=low?64:115,p=[],ci=[],ind=[],uv=[];let grass=C(T,0x718255),sage=C(T,0x929c6b),dirt=C(T,0x847c66),wet=C(T,0x56594b),bed=C(T,0x546b61),c=new T.Color();for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){let x=xmin+i*(xmax-xmin)/n,z=zmin+j*(zmax-zmin)/m,y=terrainHeight(x,z),d=inside(x,z),v=.52*noise(x*.21,z*.22)+.31*noise(x*.73,z*.83)+.17*noise(x*2.4,z*2.1),rim=smooth(-1.8,-.42,d+1.6*(noise(x*.53,z*.76)-.5)),vein=noise(x*2.7+.4,z*1.7);c.copy(grass).lerp(sage,v).lerp(dirt,clamp((.54-v)*2.4)).lerp(wet,rim*(.48+vein*.45)).lerp(bed,smooth(.1,2.1,d));c.multiplyScalar(.83+.34*v+.04*vein);p.push(x,y,z);ci.push(c.r,c.g,c.b);uv.push(x*.47,z*.47);if(i<n&&j<m){let a=j*(n+1)+i,b=a+1,dn=a+n+1,e=dn+1;ind.push(a,dn,b,b,dn,e);}}
 mesh(T,group,geometry(T,p,ci,ind,uv),new T.MeshStandardMaterial({vertexColors:true,map:grassMap(T,rng),roughness:.98}),"Meadow, alluvial banks and submerged bed");}
function addRidges(T,group,rng,low){
 // Four real terrain cross-sections. Long envelope defines the massif; asymmetric spurs,
 // concave ravines and shallow sub-ridges break the profile and front-lit bands.
 const layers=[
  {z:-88,h:35,b:0x95a5aa,l:0xb7c2c0,s:96},
  {z:-65,h:26,b:0x819696,l:0xa8b6b2,s:138},
  {z:-48,h:19,b:0x778d87,l:0x9fab9f,s:16},
  {z:-31,h:12,b:0x74896f,l:0x99a889,s:63},
 ];
 for(const [layer,v] of layers.entries()){
  const p=[],col=[],idx=[],N=low?100:188,M=low?8:14,base=C(T,v.b),lit=C(T,v.l),haze=C(T,0xa2b2ae),c=new T.Color();
  const rise=x=>{
   const lowFreq=noise(x*.015+v.s*.19,v.s*.32),mids=noise(x*.04+v.s*.59,v.s+9),cuts=noise(x*.122+v.s*.31,v.s-11);
   const folds=(1-Math.abs(2*noise(x*.055+v.s*.11,v.s*.82)-1))**1.55;
   const trough=Math.exp(-(((x-(14+layer*7))/24)**2))*(layer===3?.46:.24);
   return v.h*(.23+.32*lowFreq+.25*mids+.14*cuts+.17*folds-trough)
       +v.h*.15*(Math.sin(x*.071+v.s)**4)*smooth(.13,.64,mids);
  };
  for(let j=0;j<=M;j++)for(let i=0;i<=N;i++){
   const x=-160+i*(360/N),t=j/M,head=rise(x),bend=(noise(x*.038,v.s)*2-1)*5.2+Math.sin(x*.039+v.s)*3.4;
   const z=v.z+bend+(18+layer*1.3)*t+(noise(x*.085,v.s+3)*2-1)*1.8*t;
   const ravine=Math.abs(2*noise((x+2.3*t*Math.sin(x*.09))* .091,v.s*.36)-1)**1.7;
   const toe=(noise(x*.049+v.s,.82)-.5)*3.4,foot=Math.sin(PI*t);
   const h=(1-t)**(1.75-.22*Math.sin(x*.046+v.s*.3))*head-1.4*t
       +foot*(toe+v.h*.17*(ravine-.56)*(.25+.75*foot));
   const flank=noise(x*.08+2*t,v.s+4.3)-.5,shade=noise(x*.19+v.s*.2,t*5.1+v.s)-.5;
   c.copy(base).lerp(lit,clamp(.33+.36*(1-t)+.21*flank+.25*ravine+.1*shade)).lerp(haze,.13*(1-layer/4)+.08*t);
   c.multiplyScalar(.94+.10*flank+.14*ravine+.07*shade);
   p.push(x,h,z);col.push(c.r,c.g,c.b);
   if(j<M&&i<N){const k=j*(N+1)+i,d=k+N+1;idx.push(k,d,k+1,k+1,d,d+1);}
  }
  mesh(T,group,geometry(T,p,col,idx),new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}),'Eroded atmospheric massif '+layer);
 }
}
function plantClump(T,rng,kind,low){
 const p=[],co=[],ids=[];const n=kind===1?(low?8:12):kind===2?(low?7:10):(low?7:11);
 for(let k=0;k<n;k++){const skew=k/n*TAU+.3*rng(),dx=Math.cos(skew),dz=Math.sin(skew),ox=(rng()-.5)*.21,oz=(rng()-.5)*.21;
  const broad=kind===2,w=(broad?.046:kind===1?.018:.013)*(1+.85*rng());
  const h=(broad?.42:kind===1?.68:.2)+(broad?.58:kind===1?.7:.54)*rng(),bend=(broad?.35:kind===1?.22:.15)*(.6+rng());
  const seg=low?3:kind===0?4:5,base=p.length/3,side=low||kind===0?2:3,phase=rng();
  for(let j=0;j<=seg;j++){const t=j/seg,bump=Math.sin(PI*clamp(t*.95+.025))**(broad?.7:.4);
   const wt=w*(broad?bump*(1-.48*t):(.25+.75*bump)*(1-t*.91)),px=ox+dx*(bend*t**1.7-.12*t*(1-t)),pz=oz+dz*(bend*t**1.7);
   for(let e=0;e<side;e++){const cross=e/(side-1)*2-1,fold=side===3&&e===1?.13*bump:0;
    p.push(px+dz*wt*cross+dx*wt*fold,h*(t+.023*Math.sin(t*PI))-.08*bend*t*t+Math.abs(cross)*wt*.12,pz-dx*wt*cross+dz*wt*fold);
    const hue=(.67+.26*t+phase*.06)*(e===1&&side===3?1:.89),sun=.83+.15*t;
    co.push(hue*(kind===2?sun:.91),hue,hue*(.66+.14*phase));
    if(j<seg&&e<side-1){const i=base+j*side+e;ids.push(i,i+side,i+1,i+1,i+side,i+side+1);}
   }
  }
 }
 return geometry(T,p,co,ids);
}
function smallBlossom(T,seed){
 const rng=rand(seed),p=[],c=[],ids=[];
 for(let k=0;k<5;k++){const px=(rng()-.5)*.21,pz=(rng()-.5)*.22,h=.2+.28*rng(),tip=k*.14;
  const j=p.length/3;p.push(px-.007,0,pz,px+.007,0,pz,px+tip*.08,h,pz+.025,px+tip*.08-.01,h,pz+.025);c.push(.28,.41,.20,.3,.43,.18,.52,.6,.25,.48,.56,.23);ids.push(j,j+1,j+2,j,j+2,j+3);
  for(let petal=0;petal<5;petal++){const a=petal/5*TAU+rng()*.07,i=p.length/3,x=px+tip*.08,z=pz+.025,rr=.063+.029*rng();
   p.push(x,h,z,x+Math.cos(a-.34)*rr*.56,h+.015,z+Math.sin(a-.34)*rr*.56,x+Math.cos(a)*rr,h+.045,z+Math.sin(a)*rr,x+Math.cos(a+.34)*rr*.52,h+.026,z+Math.sin(a+.34)*rr*.52);
   const tint=.78+.2*rng();c.push(.72,.38,.15,1,.82*tint,.31,1,.93*tint,.59,1,.79*tint,.3);ids.push(i,i+1,i+2,i,i+2,i+3);
  }
 }
 return geometry(T,p,c,ids);
}
function stoneGeometry(T,idx,low){
 const src=new T.IcosahedronGeometry(1,low?1:2),pos=src.attributes.position,p=[],c=[],index=[],unique=new Map();
 const quartz=C(T,0xb5aaa0),slate=C(T,0x7b8985),olive=C(T,0x809168),wet=C(T,0x626c62),shade=new T.Color();
 for(let i=0;i<pos.count;i++){const rx=pos.getX(i),ry=pos.getY(i),rz=pos.getZ(i),key=[rx,ry,rz].map(n=>Math.round(n*100000)).join('/');
  let k=unique.get(key);if(k===undefined){k=p.length/3;unique.set(key,k);
   const rough=.8+.23*noise(rx*3.8+idx*35,ry*3.17+rz*4.6+idx)+.06*Math.sin(rx*10+ry*6+rz*8+idx*.9);
   const taper=rx*ry*idx*.055,x=rx*rough+.1*ry+idx*.045*ry,z=rz*rough+.14*rx*ry,y=Math.max(-.7,ry*rough*(.87+idx*.04)+taper);
   const grain=noise(x*10.2+idx*6,y*8.9+z*7),band=.5+.5*Math.sin(y*15+1.5*z+noise(x*7,z*7)*2.3),lump=noise(x*4.8+idx*9,z*7+y*5);
   shade.copy(slate).lerp(quartz,.22+.41*grain+.14*band).lerp(olive,smooth(.47,.91,lump+Math.max(y,0)*.17));
   const waterline=-.28+.09*Math.sin(x*13+z*7);
   shade.lerp(wet,(1-smooth(waterline-.12,waterline+.13,y))*.45).multiplyScalar((.78+grain*.26)*(.72+.26*smooth(-.56,.71,y)));
   p.push(x,y,z);c.push(shade.r,shade.g,shade.b);}
  index.push(k);
 }
 src.dispose();
 return geometry(T,p,c,index);
}
function pad(T,variant,low){
 const p=[],co=[],ind=[],rings=low?4:5,n=low?26:44,phase=variant*1.37;
 const dark=C(T,0x546c3d),mid=C(T,0x8ba275),peak=C(T,0xb9bd82),color=new T.Color();
 for(let j=0;j<=rings;j++)for(let i=0;i<=n;i++){
  const t=j/rings,u=i/n,th=.115+(TAU-.31)*u,edge=1+.069*Math.sin(th*3+phase)+.071*Math.sin(th+phase)+.027*Math.cos(th*9+phase);
  const a=(.006+t*.5)*edge,curvature=.044*Math.cos(th*2.6+phase)*t*t+.045*Math.cos(th+phase)*t*t+.017*Math.sin(th*7)*t**3;
  const center=.018*(1-t)*Math.sin(t*PI),y=center+curvature;
  const main=.5+.5*Math.cos(th*16+.57*Math.sin(th*3)*t),secondary=.5+.5*Math.cos((th-.042*t)*32);
  const vein=(1-smooth(.78,.985,main))*.06+smooth(.91,.99,main)*.53*(.49+.4*t)+smooth(.985,.998,secondary)*.08;
  const shade=noise(i*.4+variant*31,t*2.7),surface=.22+.51*shade+.19*Math.sin(t*7+th+phase);
  color.copy(dark).lerp(mid,clamp(surface)).lerp(peak,clamp(vein*(1.08-.19*t)));
  const edgeTone=1-.16*smooth(.88,1,t)+.04*Math.sin(th*7+phase)*t;
  color.multiplyScalar(edgeTone);
  p.push(Math.cos(th)*a,y,Math.sin(th)*a);co.push(color.r,color.g,color.b);
  if(j<rings&&i<n){const o=j*(n+1)+i,d=o+n+1;ind.push(o,o+1,d,d,o+1,d+1);}
 }
 return geometry(T,p,co,ind);
}
function corolla(T,variant,low){
 const p=[],co=[],ind=[],rng=rand(512+variant*119),color=new T.Color();
 const carmine=C(T,variant?0xc17e75:0xaf5a72),warm=C(T,variant?0xe5ab9c:0xdf8595),rose=C(T,variant?0xf1c8ab:0xeaa1ad),lit=C(T,variant?0xffe4c4:0xf9c3c8);
 const rings=low?3:4;
 for(let ring=0;ring<rings;ring++){
  const num=(low?[11,9,6]:[15,13,10,8])[ring],slices=low?5:8,across=low?3:4,roll=rng()*TAU;
  for(let k=0;k<num;k++){
   const th=TAU*k/num+roll+(rng()-.5)*.16,rad=(.265-ring*.057)*(.82+.25*rng()),wid=(.099-ring*.013)*(.86+.26*rng());
   const height=.098+ring*.054+.036*rng(),curl=(rng()-.46)*.12,asym=(rng()-.5)*.51,start=p.length/3;
   for(let i=0;i<=slices;i++)for(let j=0;j<=across;j++){
    const t=i/slices,v=2*j/across-1,ribbon=Math.sin(PI*t)**.68;
    const rimTaper=.007+wid*ribbon*(.82+.18*t);
    const w=v*rimTaper*(1+asym*v*.7),r=.016+rad*(Math.sin(t*1.12)/(Math.sin(1.12)))+.013*v*Math.sin(t*5);
    const skew=th+(.075*Math.sin(t*1.6)+asym*.17)*t;
    let y=.007+ring*.012+height*Math.sin(t*1.64)+curl*t**3+.39*wid*Math.abs(v)**1.6*ribbon;
    y+=.016*Math.sin(PI*t)*Math.cos(v*5+k)*(.4+.6*t); // gentle natural wrinkles
    p.push(Math.cos(skew)*r-Math.sin(skew)*w,y,Math.sin(skew)*r+Math.cos(skew)*w);
    const blush=clamp(.2+.65*t+.19*rng()-.18*v*v),rim=smooth(.6,1,Math.abs(v))*.27+.43*smooth(.69,1,t);
    color.copy(carmine).lerp(warm,.31+.42*t).lerp(rose,blush).lerp(lit,clamp(rim));
    const streak=.92+.1*Math.cos(v*17+asym*3)*Math.sin(t*PI);color.multiplyScalar(streak);co.push(color.r,color.g,color.b);
    if(i<slices&&j<across){const o=start+i*(across+1)+j,z=o+across+1;ind.push(o,o+1,z,z,o+1,z+1);}
   }
  }
 }
 return geometry(T,p,co,ind);
}
function addShore(T,group,rng,low,lotus){
 const greens=[0x76904c,0x9eaa7d,0x718c52,0xacb671,0x8b9e63,0xacac7b],stoneTints=[0xc7c3b7,0xcdcdbf,0xadb8b2,0xd4c7af,0xb7bfb3,0xc1c5be];
 const pick=a=>a[Math.floor(rng()*a.length)],rocks=[[],[],[]],fine=[],reeds=[],broad=[],wild=[],pads=[[],[]],flowers=[[],[]],stems=[],dots=[];
 const decent=(x,z)=>Math.abs(x-18.5)>2.1||Math.min(Math.abs(z-8),Math.abs(z-26))>7.5;
 // Patch sites rather than a picket fence: pockets of gray stone, alternating with sedge beds and the muddy rim.
 const rockSeeds=[[-8,1],[.5,2.4],[4.4,.7],[7,1.45],[10.7,1.7],[14.2,1.1],[24,2.0],[28.3,.85],[33.1,1.6],[40,2.8]];
 for(const side of [-1,1])for(let h=0;h<rockSeeds.length;h++){
  const [base,cluster]=rockSeeds[h],cx=base+(.4+rng()*.55)*side;
  for(let k=0;k<(low?6:10);k++){
   const x=cx+(rng()-.5)*cluster*2.4,z=(side<0?north(x):south(x))+side*(.45+rng()*.92-.4*Math.cos(k*1.8));
   if(!decent(x,z))continue;
   const size=(k===0?.68+.45*rng():.12+.49*rng()**1.7)*(.93+.2*Math.sin(h));
   rocks[(h+k)%3].push([x,terrainHeight(x,z)+size*.09,z,size*(.91+rng()*.83),size*(.42+rng()*.53),size*(.73+rng()*.53),rng()*TAU,pick(stoneTints),rng()*.5-.25,rng()*.38-.19]);
  }
 }
 for(let i=0;i<(low?1100:1910);i++){
  const x=-19+rng()*68,z=-13+rng()*59,d=inside(x,z);
  const colony=.58*noise(x*.41,z*.4)+.24*noise(x*.77+16,z*.74)+.18*noise(x*1.23,z*1.12);
  if(d>.21||!decent(x,z)||colony<.35||(d< -13&&rng()<.2))continue;
  const size=.42+.72*rng(),variety=.76+colony*.6;
  fine.push([x,terrainHeight(x,z)-.016,z,size,size*variety,size,rng()*TAU,pick(greens),0,.06*rng()]);
 }
 for(const side of [-1,1]){
  for(let k=0;k<(low?28:49);k++){
   const cx=-10+rng()*50,cz=(side<0?north(cx):south(cx))+side*(.29+rng()*2.1);
   const dense=noise(cx*.6,cz*.69);if(!decent(cx,cz)||dense<.22)continue;
   for(let a=0;a<3;a++){
    const x=cx+(rng()-.5)*1.36,z=cz+(rng()-.5)*.52,size=.5+.64*rng(),d=inside(x,z);
    if(d>.56||!decent(x,z))continue;
    const y=terrainHeight(x,z)-.014,rec=[x,y,z,size,size*(.68+rng()*.62),size,rng()*TAU,pick(greens)];
    (a%2===0?reeds:broad).push(rec);if(a===2&&rng()<.61)wild.push([x+.22,y,z+.06,size*.73,size*.79,size*.71,rng()*TAU,0xffffff]);
   }
  }
 }
 // Visible bends of the far bank, directed near the boulders already placed above.
 const wetlands=[[6.2,.9],[8.15,1.12],[10.55,.95],[12.6,1.4],[15.1,.98],[22.7,1.2],[25.45,1.15],[27.7,.8],[30.6,1.28],[34.1,1.44],[36.8,1.22],[40.0,1.5],[43.7,.96]];
 for(let i=0;i<wetlands.length;i++){
  const [cx,width]=wetlands[i];
  const near=(i%2===0?.27:.56),rs=low?3:6,vs=low?5:9;
  for(let c=0;c<rs;c++){
   const x=cx+(rng()-.5)*width*1.42,z=north(x)+.1-(c%2===0?.25:.45)-rng()*.59;
   if(!decent(x,z))continue;
   const size=(c===0?.56+.38*rng():.14+.33*rng()**1.5)*(1-.16*rng());
   rocks[(c+i)%3].push([x,terrainHeight(x,z)+.07,z,size*(1+.5*rng()),size*(.55+.35*rng()),size*(.83+.63*rng()),rng()*TAU,pick(stoneTints),rng()*.45-.25,rng()*.3-.15]);
  }
  for(let k=0;k<vs;k++){
   const x=cx+(rng()-.5)*width*2.17,z=north(x)-near-rng()*1.91+Math.sin(k*.9)*.11;
   if(!decent(x,z))continue;
   const y=terrainHeight(x,z)-.018,size=.45+rng()*.56,rot=rng()*TAU;
   const rec=[x,y,z,size*.9,size*(.63+rng()*.63),size,rot,pick(greens)];
   (k%3===0?reeds:k%3===1?broad:fine).push(rec);
   if(k%4===0)wild.push([x+.12,y,z+.21,size*.67,size*.86,size*.76,rot,0xf5eeb6]);
  }
 }
 // Fine near-camera sedges rise naturally from the near bank, not from the deep water.
 for(let i=0;i<(low?15:31);i++){
  const x=13.95+rng()*1.75,z=24.22+rng()*1.55,d=inside(x,z);
  if(d>.85||!decent(x,z))continue;
  const y=terrainHeight(x,z),size=.67+.52*rng();
  (i%3===0?reeds:broad).push([x,y-.02,z,size,size*(1+.23*rng()),size,.41+rng()*2.2,pick(greens)]);
  if(i%4===0)wild.push([x-.1,y+.02,z-.16,size*.9,size*1.05,size,.45*rng(),0xffffff]);
 }
 for(let v=0;v<3;v++)stamp(T,group,stoneGeometry(T,v,low),new T.MeshStandardMaterial({vertexColors:true,roughness:.98}),rocks[v],'Varied mottled stone '+v,true);
 const vegetation=new T.MeshStandardMaterial({vertexColors:true,roughness:.92,side:T.DoubleSide});
 stamp(T,group,plantClump(T,rng,0,low),vegetation,fine,'Irregular patch grass');
 stamp(T,group,plantClump(T,rng,1,low),vegetation,reeds,'Bent shore reeds');
 stamp(T,group,plantClump(T,rng,2,low),vegetation,broad,'Folded sedge leaf rosettes');
 stamp(T,group,smallBlossom(T,91),vegetation,wild,'Bankside wildflowers');
 if(!lotus)return;
 const greensPad=[0xbac8a1,0xcad59b,0xa7bda2,0xb4c298,0xb3bca0],petalTints=[0xffffff,0xfff3f2,0xffe6e0,0xfff4e4,0xffeaf7];
 const bedY=(x,z)=>Math.max(-.93,terrainHeight(x,z));
 const stemAt=(x,y,z,w)=>{const b=bedY(x,z),dy=y-b;if(dy>.12){const rx=(rng()-.45)*.21,rz=(rng()-.46)*.22;stems.push([x+.5*dy*Math.sin(rz),(y+b)/2,z-.5*dy*Math.sin(rx),w,dy*1.015,w,0,0x91a472,rx,rz]);}};
 const leafAt=(x,y,z,size,v)=>{if(inside(x,z)<.56||Math.abs(x-18.5)<2.12)return;
  pads[v].push([x,y,z,size*(.8+.27*rng()),size,size*(.8+.27*rng()),rng()*TAU,pick(greensPad),rng()*.39-.16,rng()*.42-.19]);if(y>-.34)stemAt(x,y,z,.7);};
 const flowerAt=(x,y,z,size,v)=>{if(inside(x,z)<.65||Math.abs(x-18.5)<2.12)return;
  flowers[v].push([x,y,z,size,size*(.78+.27*rng()),size,rng()*TAU,pick(petalTints),rng()*.4-.19,rng()*.4-.19]);stemAt(x,y,z,.81);
  dots.push([x,y+.117*size,z,.063*size,.026*size,.063*size,.3,0xd1ad58]);};
 const clusters=[[6.2,22.7,2.05],[4,15.8,2.45],[2.5,11.85,1.32],[9.9,11.25,2.1],[14.1,11.4,1.9],[24.3,11.6,1.6],[31.5,22.8,2.2],[35.4,17.1,2.5],[24.1,23.4,1.55]];
 for(let j=0;j<clusters.length;j++){
  const [cx,cz,radius]=clusters[j],amount=low?6:9;
  for(let i=0;i<amount;i++){
   const a=rng()*TAU,dist=radius*Math.sqrt(rng()),x=cx+dist*Math.cos(a),z=cz+dist*Math.sin(a)*.56,d=inside(x,z);
   if(d<.63)continue;const s=.48+.45*rng();
   leafAt(x,-.423+(i%5===1?.15+rng()*.17:.035*rng()),z,s,(j+i)%2);
   if(i===2||i===6)flowerAt(x+.14,-.17+.38*rng(),z-.12,.61+.49*rng(),j%2);
  }
 }
 // Stagger height and notes of color across the front-left. A few pads touch the water
 // while taller contoured foliage overlaps lower edge; leave a clear open-water passage.
 const foreground=[
  [11.68,20.65,-.015,.67],[12.21,21.94,.53,.91],[13.24,21.08,.74,.82],
  [14.0,21.12,.11,.54],[14.35,22.73,.27,.71],
 ];
 for(let k=0;k<foreground.length;k++){
  const [x,z,y,size]=foreground[k];if(low&&k%2===0)continue;
  flowerAt(x,y,z,size,k%2);
  for(let j=0;j<(low?2:3);j++){
   const theta=TAU*(j/3)+k*.52+.46*rng(),d=.21+.59*rng(),s=.48+.51*rng(),by=[-.415,-.17,.009][j]+.072*rng();
   leafAt(x+Math.cos(theta)*d,by,z+Math.sin(theta)*d,s,(j+k)%2);
  }
 }
 const lilyMat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.89});
 const petalMat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.76});
 for(let k=0;k<2;k++){
  stamp(T,group,pad(T,k,low),lilyMat,pads[k],'Veined asymmetrical lotus pads '+k);
  stamp(T,group,corolla(T,k,low),petalMat,flowers[k],'Overlapping sculpted lotus petals '+k);
 }
 stamp(T,group,new T.CylinderGeometry(.009,.015,1,6),new T.MeshStandardMaterial({roughness:.92}),stems,'Tapered lotus stems');
 stamp(T,group,new T.SphereGeometry(1,8,5),new T.MeshStandardMaterial({roughness:.74}),dots,'Lotus ochre centres');
}
export const sampleTerrainHeight=terrainHeight;
export function createLand(THREE,{seed=1,quality='high',lotus=true,groundBounds}={}){const T=THREE,rng=rand(seed),group=new T.Group(),low=quality==='low'||quality==='draft';if(groundBounds)group.userData.groundBounds=groundBounds;group.name="Dao Nguyen • terrain and lotus shore";addGround(T,group,rng,low);addRidges(T,group,rng,low);addShore(T,group,rng,low,lotus);group.userData.seed=seed;group.userData.quality=low?'low':'high';return group;}
