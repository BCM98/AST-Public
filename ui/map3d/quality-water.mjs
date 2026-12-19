/**
 * AST map3d water, Three r187. Reusable world-XZ pond at untransformed group origin.
 * createWater(THREE, { scene, renderer, quality, seed, terrainHeight(x,z),
 *   xMin, xMax, zMin, zMax, surfaceY, waveSpeed, rippleStrength, reflectionStrength,
 *   shallowColor, deepColor, plants:true }). Attach group to scene.
 * Before the main render call update(seconds, camera); dispose() removes allocated GPU resources.
 * high: real clipped planar reflection. balanced: procedural sky approximation, no offscreen pass.
 * low: flat built-in phong water; no custom water program or reflection target.
 * Depth is sampled in metres from terrainHeight where supplied; otherwise a bank-distance estimate.
 */
export const WATER_VERTEX = /* glsl */ `
attribute float bedDepth;
varying vec3 vWorld;
varying float vBed;
varying vec4 vMirror;
uniform mat4 mirrorVP;
#include <fog_pars_vertex>
void main(){
  vec4 w=modelMatrix*vec4(position,1.0);
  vWorld=w.xyz; vBed=bedDepth; vMirror=mirrorVP*w;
  vec4 mvPosition=viewMatrix*w;
  gl_Position=projectionMatrix*mvPosition;
  #include <fog_vertex>
}`;

export const WATER_FRAGMENT = /* glsl */ `
uniform float seconds, strength, reflStrength, mirrorReady;
uniform vec3 shallowTint, deepTint;
uniform sampler2D mirrored;
varying vec3 vWorld;
varying float vBed;
varying vec4 vMirror;
#include <fog_pars_fragment>
float hash2(vec2 p){
 p=mod(p, 251.0); vec3 s=fract(p.xyx*vec3(.1031,.1099,.0973)); s+=dot(s,s.yzx+31.32); return fract((s.x+s.y)*s.z);
}
float smoothNoise(vec2 p){
 vec2 a=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
 return mix(mix(hash2(a),hash2(a+vec2(1,0)),f.x),mix(hash2(a+vec2(0,1)),hash2(a+1.0),f.x),f.y);
}
void main(){
 vec2 p=vWorld.xz; float t=seconds; vec3 eye=normalize(cameraPosition-vWorld);
 float farD=smoothstep(14.0,72.0,length(cameraPosition-vWorld));
 float m=smoothNoise(p*.27+vec2(t*.03,-t*.022));
 float a=dot(p,vec2(.95,.31))*5.7+t*1.9+2.9*m;
 float b=dot(p,vec2(-.45,.89))*9.3-t*2.2+2.7*m;
 float c=dot(p,vec2(.75,-.66))*20.7+t*3.1+4.2*m;
 float cutoff=1.0-smoothstep(.35,2.25,max(fwidth(c),.001));
 vec2 slope=(vec2(.95,.31)*cos(a)*.036+vec2(-.45,.89)*cos(b)*.026+
             vec2(.75,-.66)*cos(c)*.010*cutoff)*strength*mix(1.0,.28,farD);
 vec3 N=normalize(vec3(-slope.x,1.,-slope.y)), R=reflect(-eye,N);
 float incidence=clamp(dot(eye,N),0.0,1.0);
 float fres=.021+.979*pow(1.0-incidence,5.0);
 float bed=max(vBed,0.0), deep=1.0-exp(-bed*.89);
 float stone=mix(smoothNoise(p*3.2),smoothNoise(p*14.7),.20);
 vec3 base=mix(shallowTint,deepTint,deep)*mix(.86,1.15,stone);
 float caustic=pow(max(0.0,1.0-abs(sin(a*.55+b*.32+.8*cos(c*.18)))),9.0)*cutoff;
 base+=vec3(.018,.028,.016)*caustic*exp(-bed*1.3);
 vec3 sky=mix(vec3(.27,.38,.38),vec3(.46,.60,.67),smoothstep(.07,.94,R.y));
 vec3 reflected=sky;
 #ifdef AST_PLANAR
 if(mirrorReady>.5 && vMirror.w>.0001){
   vec2 uv=vMirror.xy/vMirror.w*.5+.5;
   vec2 warp=vec2(slope.x+.55*slope.y,slope.y-.42*slope.x)*(.055+.026*fres);
   vec2 uv2=clamp(uv+warp,0.002,0.998);
   float useTex=smoothstep(0.0,.035,min(min(uv.x,uv.y),min(1.0-uv.x,1.0-uv.y)));
   reflected=mix(sky,texture2D(mirrored,uv2).rgb*vec3(.79,.88,.90),useTex);
 }
 #endif
 vec3 sun=normalize(vec3(-.38,.72,-.57)),H=normalize(eye+sun);
 float glint=pow(max(dot(N,H),0.0),175.0)*(1.0-.9*farD);
 // Mix mirror reflection, in-water scattering and the actual scene below the water.
 // Straight-alpha form of R*F + scatter*(1-F)*(1-T) + bed*(1-F)*T.
 // T estimates optical transmission from actual vertical-bed depth and view angle.
 float refl=clamp((.035+.91*fres)*reflStrength,0.0,.94);
 float travel=bed/(.48+.52*incidence);
 float transmission=exp(-travel*.37);
 float scatter=(1.0-refl)*(1.0-transmission);
 float opacity=max(.025,refl+scatter);
 vec3 outColor=(base*scatter+reflected*refl)/opacity;
 outColor+=vec3(1.0,.87,.63)*glint*.14;
 gl_FragColor=vec4(outColor,clamp(opacity,.025,.97));
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 #include <fog_fragment>
}`;

const clamp=(x,a,b)=>Math.min(Math.max(x,a),b);
function seeded(seed){let a=seed>>>0;return ()=>{a=(1664525*a+1013904223)>>>0;return a/4294967296;};}
function colorOf(T,hex){return new T.Color(hex);}
function meshData(T,p,c,ix){
 let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(c,3));g.setIndex(ix);g.computeVertexNormals(); return g;
}
// Radial lotus leaves: rounded, notched, ribbed discs with scalloped margins; colors in linear space.
function padGeom(T){
 const pos=[],col=[],ix=[],n=38,rings=5;
 for(let j=0;j<=rings;j++)for(let i=0;i<=n;i++){
  const s=j/rings,ang=-Math.PI+.18+(2*Math.PI-.36)*i/n, w=(.96+.038*Math.sin(8*ang)+.025*Math.cos(13*ang));
  const y=.041*s*s+.023*Math.cos(9*ang)*s-.032*(1-s)*(1-s),vein=Math.max(0,Math.cos(9*ang))**8;
  const C=colorOf(T,'#496740').lerp(colorOf(T,'#91a85a'),clamp(.17+.43*s+.24*vein,0,1));
  pos.push(Math.cos(ang)*s*w,y,Math.sin(ang)*s*w);col.push(C.r,C.g,C.b);
  if(i<n&&j<rings){const a=j*(n+1)+i,b=a+n+1;ix.push(a,a+1,b,a+1,b+1,b);}
 }
 return meshData(T,pos,col,ix);
}
// One curved petal factory contributes to a single indexed flower geometry across three whorls.
function blossomGeom(T){
 const pos=[],col=[],ix=[],rows=6,cols=6;
 for(let k=0;k<3;k++)for(let j=0,n=[13,10,8][k];j<n;j++){
  let th=2*Math.PI*(j+.41*k)/n,off=pos.length/3,ca=Math.cos(th),sa=Math.sin(th);
  for(let a=0;a<=rows;a++)for(let b=0;b<=cols;b++){
    const t=a/rows,u=b/cols*2-1,sp=Math.sin(Math.PI*t)**.72;
    const width=(.119-.021*k)*sp*u,rad=.035+(.35-.088*k)*t;
    const h=.034*k+(.145+.051*k)*t+.065*Math.sin(Math.PI*t)+.036*(1-u*u)*sp;
    pos.push(rad*ca-width*sa,h,rad*sa+width*ca);
    const C=colorOf(T,'#f5d4b8').lerp(colorOf(T,k===2?'#ee95a1':'#d86888'),.21+.50*t+.20*u*u);
    col.push(C.r,C.g,C.b);
    if(a<rows&&b<cols){let n=off+a*(cols+1)+b;ix.push(n,n+cols+1,n+1,n+1,n+cols+1,n+cols+2);}
  }
 }
 return meshData(T,pos,col,ix);
}
function makePlantGroup(T,{quality,seed,y,xMin,xMax,zMin,zMax}){
 const root=new T.Group(),rnd=seeded(seed+904);root.name='lotus-and-pads';
 const sparse=quality==='low',deltaX=xMax-xMin,deltaZ=zMax-zMin;
 const anchors=[[.385,.79],[.423,.86],[.472,.69],[.324,.35],[.511,.31],[.225,.82],[.61,.68],[.64,.28],[.28,.15],[.33,.62],[.71,.17],[.76,.75]];
 const groups=sparse?anchors.filter((_,i)=>i%2===0):anchors;
 const pads=[],blooms=[],stems=[];const o=new T.Object3D();
 for(const [ua,va] of groups){
  const xx=xMin+ua*deltaX, zz=zMin+va*deltaZ;
  const n=sparse?6:9+Math.floor(rnd()*7);
  for(let i=0;i<n;i++){
   const a=rnd()*Math.PI*2,d=Math.sqrt(rnd());let x=xx+Math.cos(a)*d*1.6,z=zz+Math.sin(a)*d*1.27;
   // Preserve open water in the bridge lane.
   if(x>16.2&&x<19.8)continue;
   const s=.18+rnd()*.33,py=y+.026+(i%4)*.009+(i%7===0?.13:0);
   o.position.set(x,py,z);o.rotation.set((rnd()-.5)*.15,rnd()*6.28,(rnd()-.5)*.19);o.scale.set(s,1,s*(.85+.20*rnd()));o.updateMatrix();pads.push(o.matrix.clone());
   if(i===1||(!sparse&&i===6)){
    const sy=y+.18+rnd()*.32,fx=x+.06,fz=z+.04,sc=.52+rnd()*.52;
    o.position.set(fx,sy,fz);o.rotation.set(.02,rnd()*6.28,(rnd()-.5)*.20);o.scale.setScalar(sc);o.updateMatrix();blooms.push(o.matrix.clone());
    o.position.set(fx,(y-.08+sy)/2,fz);o.rotation.set(0,0,0);o.scale.set(1,sy-y+.08,1);o.updateMatrix();stems.push(o.matrix.clone());
   }
  }
 }
 const asset=(geo,mat,matrices,tag)=>{if(!matrices.length){geo.dispose();mat.dispose();return}
  const mesh=new T.InstancedMesh(geo,mat,matrices.length);mesh.name=tag;matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.computeBoundingSphere();mesh.receiveShadow=true;root.add(mesh);};
 asset(padGeom(T),new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.68}),pads,'carved-veins-lily-pads');
 asset(blossomGeom(T),new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.71}),blooms,'three-whorl-lotus');
 asset(new T.CylinderGeometry(.008,.011,1,5),new T.MeshStandardMaterial({color:'#63824d',roughness:.86}),stems,'lotus-stems');return root;
}
// Small real cobbles on sampled underwater terrain. No glossy sprites or image-plane texture.
function makeShoal(T,h,y,x0,x1,z0,z1,seed,quality){
 const r=seeded(seed+508),n=quality==='high'?620:220,mat=new T.MeshStandardMaterial({roughness:.97}),
       geo=new T.DodecahedronGeometry(1,0),obj=new T.InstancedMesh(geo,mat,n),p=new T.Object3D();
 let i=0;
 for(let k=0;k<n*15&&i<n;k++){
  const x=x0+(x1-x0)*r(), z=z0+(z1-z0)*r(), ground=h(x,z), d=y-ground;
  if(!(d>.14&&d<1.55)||r()<Math.max(0,(d-.65)*.68))continue;
  const size=.031+.105*r()**2+(r()<.12?.08:0);
  p.position.set(x,ground+.13*size,z);p.scale.set(size*(.9+r()*.9),size*(.47+r()*.46),size*(.78+r()*.63));
  p.rotation.set(.32*(r()-.5),Math.PI*2*r(),.44*(r()-.5));p.updateMatrix();obj.setMatrixAt(i,p.matrix);
  const c=colorOf(T,r()<.28?'#69746c':r()<.60?'#556659':'#8a886f');c.multiplyScalar(.76+.31*r());obj.setColorAt(i,c);i++;
 }
 obj.count=i;obj.name='Actual submerged gravel and cobbles';obj.receiveShadow=true;obj.computeBoundingSphere();return obj;
}
function size(v,fallback,min,max){return Number.isFinite(v)?clamp(v,min,max):fallback;}
export function createWater(T,opts={}){
 const {scene,renderer}=opts;
 const quality=['low','balanced','high'].includes(opts.quality)?opts.quality:'high';
 const xMin=opts.xMin??-28,xMax=opts.xMax??64,zMin=opts.zMin??8,zMax=opts.zMax??26,y=opts.surfaceY??-.45;
 if (![xMin,xMax,zMin,zMax,y].every(Number.isFinite)||xMax<=xMin||zMax<=zMin)throw new RangeError('Invalid pond bounds');
 const high=quality==='high'&&!!renderer?.isWebGLRenderer&&!!scene;
 const group=new T.Group(); group.name='AST lotus pond';
 const info={quality,reflection:quality==='low'?'none':high?'real-planar-render-target':'approximate-sky',depth:typeof opts.terrainHeight==='function'?'terrain-sampled':'shore-distance-estimate',captures:0};
 const reflectionSize=Math.round(size(opts.reflectionSize,768,128,1024)),interval=1/size(opts.reflectionRate,15,1,60);
 info.reflectionSize=high?reflectionSize:0;
 const target=high?new T.WebGLRenderTarget(reflectionSize,reflectionSize,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,generateMipmaps:false,depthBuffer:true}):null;
 let refReady=false,disposed=false,lastT=-1e6,lastRevision=null,lastLayers=null;
 const prevCameraWorld=new T.Matrix4(),prevCameraProjection=new T.Matrix4();
 const texVP=new T.Matrix4(); const makeColor=(h,def)=>new T.Color(h??def);
 const uu=quality==='low'?null:T.UniformsUtils.merge([T.UniformsLib.fog,{
  seconds:{value:0},strength:{value:size(opts.rippleStrength,1,0,3)},reflStrength:{value:size(opts.reflectionStrength,1,0,1.5)},
  mirrorReady:{value:0},mirrorVP:{value:new T.Matrix4()},mirrored:{value:null},
  shallowTint:{value:makeColor(opts.shallowColor,'#478e7f')},deepTint:{value:makeColor(opts.deepColor,'#1a544a')}
 }]);if(target)uu.mirrored.value=target.texture;
 const material=quality==='low'?new T.MeshPhongMaterial({color:opts.deepColor??'#477f77',specular:'#789691',shininess:46,transparent:true,opacity:.80,depthWrite:false}):new T.ShaderMaterial({
  name:'AST water / '+quality,uniforms:uu,defines:high?{AST_PLANAR:1}:{},vertexShader:WATER_VERTEX,fragmentShader:WATER_FRAGMENT,fog:true,transparent:true,depthWrite:false
 });
 const g=new T.PlaneGeometry(xMax-xMin,zMax-zMin,Math.ceil(size(xMax-xMin,24,2,100)),Math.ceil(size(zMax-zMin,14,2,64)));
 g.rotateX(-Math.PI/2);g.translate((xMax+xMin)*.5,y,(zMax+zMin)*.5);
 const pos=g.getAttribute('position'),depth=new Float32Array(pos.count);
 for(let i=0;i<pos.count;i++){let x=pos.getX(i),z=pos.getZ(i);
  let d=typeof opts.terrainHeight==='function'?y-opts.terrainHeight(x,z):Math.max(0,Math.min(z-zMin,zMax-z,x-xMin,xMax-x))*.45;
  depth[i]=Number.isFinite(d)?clamp(d,.001,30):1;
 }
 g.setAttribute('bedDepth',new T.BufferAttribute(depth,1));
 const water=new T.Mesh(g,material);water.name='GLSL pond surface';water.renderOrder=1;group.add(water);
 if(quality!=='low'&&opts.shoal!==false&&typeof opts.terrainHeight==='function')group.add(makeShoal(T,opts.terrainHeight,y,xMin,xMax,zMin,zMax,opts.seed??1,quality));
 if(opts.plants!==false)group.add(makePlantGroup(T,{quality,seed:opts.seed??1,y,xMin,xMax,zMin,zMax}));
 const mirror=new T.PerspectiveCamera(),eye=new T.Vector3(),look=new T.Vector3(),up=new T.Vector3(),nWorld=new T.Vector3(0,1,0),point=new T.Vector3(0,y,0);
 const plane=new T.Plane(),clip=new T.Vector4(),q=new T.Vector4(),vp=new T.Vector4(),scissor=new T.Vector4();
 function capture(camera){
  camera.updateWorldMatrix(true,false);eye.setFromMatrixPosition(camera.matrixWorld); if(eye.y<=y+.01)return false;
  camera.getWorldDirection(look);look.y*=-1;up.set(0,1,0).transformDirection(camera.matrixWorld);up.y*=-1;mirror.position.set(eye.x,2*y-eye.y,eye.z);mirror.up.copy(up);mirror.lookAt(look.add(mirror.position));mirror.updateMatrixWorld(true);mirror.layers.mask=camera.layers.mask;
  mirror.near=camera.near;mirror.far=camera.far;mirror.projectionMatrix.copy(camera.projectionMatrix);
  // A reflected camera sees from below the water; replace its near plane with the water plane.
  const P=mirror.projectionMatrix,e=P.elements;plane.setFromNormalAndCoplanarPoint(nWorld,point).applyMatrix4(mirror.matrixWorldInverse);clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant);
  q.set(Math.sign(clip.x)||1,Math.sign(clip.y)||1,1,1).applyMatrix4(mirror.projectionMatrixInverse.copy(P).invert());
  const denominator=clip.dot(q);if(Math.abs(denominator)<1e-5)return false;
  clip.multiplyScalar(2/denominator);e[2]=clip.x;e[6]=clip.y;e[10]=clip.z+1-.0005;e[14]=clip.w;
  mirror.projectionMatrixInverse.copy(P).invert();texVP.multiplyMatrices(P,mirror.matrixWorldInverse);
  const old=renderer.getRenderTarget(),oldFace=renderer.getActiveCubeFace(),oldMip=renderer.getActiveMipmapLevel(),oldXR=renderer.xr.enabled,oldShadow=renderer.shadowMap.autoUpdate,vis=water.visible,oldScissor=renderer.getScissorTest();
  renderer.getViewport(vp);renderer.getScissor(scissor);
  try{water.visible=false;renderer.xr.enabled=false;renderer.shadowMap.autoUpdate=false;renderer.setRenderTarget(target);renderer.setScissorTest(false);renderer.clear();renderer.render(scene,mirror);info.captures++;}
  finally{water.visible=vis;renderer.xr.enabled=oldXR;renderer.shadowMap.autoUpdate=oldShadow;renderer.setRenderTarget(old,oldFace,oldMip);renderer.setViewport(vp);renderer.setScissor(scissor);renderer.setScissorTest(oldScissor);}
  uu.mirrorVP.value.copy(texVP);return true;
 }
 return {group,info,surface:water,update(t,camera,sceneRevision){
  if(disposed||!Number.isFinite(t))return;
  if(uu)uu.seconds.value=(t%4096)*size(opts.waveSpeed,1,0,6);
  if(high&&camera?.isPerspectiveCamera){
   camera.updateWorldMatrix(true,false);
   // Without an explicit scene revision keep sampling on the legacy cadence:
   // consumers may animate reflected meshes, not just the water shader.
   const revision=Number.isSafeInteger(sceneRevision)&&sceneRevision>=0?sceneRevision:null;
   const moved=lastLayers!==camera.layers.mask||!prevCameraWorld.equals(camera.matrixWorld)||!prevCameraProjection.equals(camera.projectionMatrix);
   if(!refReady||moved||revision!==lastRevision||t<lastT||(revision===null&&t-lastT>=interval)){refReady=capture(camera);lastT=t;lastRevision=revision;lastLayers=camera.layers.mask;prevCameraWorld.copy(camera.matrixWorld);prevCameraProjection.copy(camera.projectionMatrix);}
  }
  if(uu)uu.mirrorReady.value=refReady?1:0;
 },setParameters(p={}){
  if(uu){if(Number.isFinite(p.rippleStrength))uu.strength.value=clamp(p.rippleStrength,0,3);
   if(Number.isFinite(p.reflectionStrength))uu.reflStrength.value=clamp(p.reflectionStrength,0,1.5);
   if(p.shallowColor!=null)uu.shallowTint.value.set(p.shallowColor);if(p.deepColor!=null)uu.deepTint.value.set(p.deepColor);
  }else if(p.deepColor!=null)material.color.set(p.deepColor);
  if(Number.isFinite(p.waveSpeed))opts.waveSpeed=clamp(p.waveSpeed,0,6);
 },dispose(){
  if(disposed)return;disposed=true;group.removeFromParent();target?.dispose();
  group.traverse(n=>{if(n.isMesh){n.geometry.dispose();n.material.dispose();if(n.isInstancedMesh)n.dispose();}});
 }};
}
