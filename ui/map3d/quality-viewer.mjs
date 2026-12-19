import * as T from '../../vendor/three/build/three.module.js';
import {createLand,terrainHeight} from './quality-land.mjs';
import {createBridge} from './quality-bridge.mjs';
import {createFoliage, makeSectorTrees} from './quality-foliage.mjs';
import {createWater} from './quality-water.mjs';
import {createMapFrameMeter,recommendMapTier} from './quality-metrics.mjs';
import {createQualityAdvisor} from './quality-advisor.mjs';
import {evaluateVisualSettings} from './quality-guidance.mjs';
import {captureArtPreset,planArtApplication} from './quality-preset.mjs';
import {installArtControls} from './quality-art-controls.mjs';
let wetApi=null,sectorTrees=null,sectorLake=null,sectorKey=null,sectorCount=0;
let isCompact=false, GW=36,GH=32,GX=0,GZ=0;
let isWorld512=false,worldForm=null,worldGroup=null,worldApi=null,worldMap=null,worldBaseline=null,worldRouteLayer=null,worldFogNear=.0128,artControls,orbitCustom=false,storedCamera=null;
const outerKeys=new Set(['overview','lookout','pass','wetland','terrace']);
function worldSurface(x,z){if(worldGroup?.userData.surface)return worldGroup.userData.surface(x,z);if(x>=-46&&x<=81&&z>=-42&&z<=59)return terrainHeight(x,z);return worldApi.sampleWorldHeight(x,z,{seed:profile.seed,terrainHeight})}
function dropSector(){if(sectorLake){sectorLake.dispose();sectorLake=null}if(sectorTrees){sectorTrees.removeFromParent();sectorTrees.userData.dispose?.();sectorTrees=null}sectorKey=null;sectorCount=0;}
function setSector(key){if(key===sectorKey)return;dropSector();sectorKey=key;const flat=worldGroup?.getObjectByName('Western wetland water');if(flat)flat.visible=key!=='wetland';
 if(!key)return;const records=makeSectorTrees({sector:key,seed:profile.seed,density:groveDensity}).map(r=>({...r,y:worldSurface(r.x,r.z)-.035}));sectorCount=records.length;sectorTrees=createFoliage(T,{trees:records,quality:profile.quality,seed:(profile.seed^0x73cd)>>>0});S.add(sectorTrees);
 if(key==='wetland'&&wetApi){sectorLake=wetApi.createWetlandDetail(T,{scene:S,renderer,quality:profile.quality,seed:profile.seed,worldSurface});sectorLake.setParameters?.({waveSpeed:profile.waveSpeed,rippleStrength:profile.rippleStrength,reflectionStrength:reflectionGain});S.add(sectorLake.group)}renderer.shadowMap.needsUpdate=true;}
function worldRoute(){if(worldRouteLayer)matsDispose(worldRouteLayer);worldRouteLayer=null;if(!worldForm?.routeInfo)return;
 const info=worldForm.routeInfo(),pts=info.path.map(([col,row])=>{const x=-236+col*8,z=-236+row*8;return new T.Vector3(x,worldSurface(x,z)+.8,z)});if(pts.length>1){worldRouteLayer=new T.Line(new T.BufferGeometry().setFromPoints(pts),new T.LineBasicMaterial({color:0xffcf69,depthTest:false}));worldRouteLayer.renderOrder=10;worldRouteLayer.visible=routeOn;S.add(worldRouteLayer)}view.dataset.routeSteps=String(info.steps??'blocked');drawRequested()}

let meter,advisor,treeCount=0,loopTimer=0,softwareRenderer=false,hemisphere,sun,groveDensity=1,reflectionGain=.94,lastArtSeed;
const $=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s));
const view=$('#viewport'), out=$('#msg'), clean=()=>document.body.classList.toggle('clean');
const say=t=>{out.textContent=t}, clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const S=new T.Scene(), cam=new T.PerspectiveCamera(50,1,.075,350), ray=new T.Raycaster(),hit=new T.Vector3(),plane=new T.Plane(new T.Vector3(0,1,0),-.38);
const skyColor='#c9d8d9';S.background=new T.Color(skyColor);S.fog=new T.FogExp2('#bdcbc8',.0128);
let modifications; let renderer,profile,map,land,trees,bridge,water,grid,routeLayer,routeOn=false,editor=false,brush='.',cameraMode='shore',paused=false,frame=0,t=2,last=0,drag=null,angle=0,elev=0,dist=0,aim=new T.Vector3(),savedTarget=new T.Vector3();
const rotations={shore:[[11.8,2.52,26.03],[20.6,-.38,8.15]],bridge:[[18.5,2.25,26.45],[17.7,2.15,7.2]],wide:[[4,9.7,35.5],[16.6,1.4,11]],plan:[[18,62,16.01],[18,0,16]]};
function option(key,val){all('['+key+']').forEach(b=>b.setAttribute('aria-pressed',String(b.getAttribute(key)===val)));}
function strictRecipe(o){
 if(!o||Object.keys(o).sort().join('|')!=='cell_size|grid|name|schema'||o.schema!=='ast.map3d/1'||typeof o.name!=='string'||o.name.trim()!==o.name||!o.name.length||[...o.name].length>80||/[\x00-\x1f\x7f-\x9f]/.test(o.name)||!Array.isArray(o.grid)||o.grid.length!==GH||!o.grid.every(r=>typeof r==='string'&&r.length===GW&&/^[.SG#]+$/.test(r))||o.cell_size!==1||o.grid.join('').split('S').length!==2||o.grid.join('').split('G').length!==2)throw Error('Cảnh này dùng lưới '+GW+' × '+GH+', ô 1 m và đúng một S/G.');
 return {...o,grid:o.grid.slice()};
}
function strictProfile(o){
 if(!o||o.schema!=='ast.scene/1'||o.preset!=='lotus'||!Number.isInteger(o.seed)||o.seed<0||o.seed>2147483647||!['high','balanced','low'].includes(o.quality))throw Error('Cấu hình cảnh không hợp lệ.');
 for(const k of ['waveSpeed','rippleStrength'])if(!Number.isFinite(o[k])||o[k]<0||o[k]>2)throw Error('Thông số gợn cần nằm trong 0–2.');
 return {schema:o.schema,preset:o.preset,seed:o.seed,quality:o.quality,waveSpeed:o.waveSpeed,rippleStrength:o.rippleStrength};
}
function route(){const g=map.grid,W=GW,H=GH,L=g.join(''),a=L.indexOf('S'),b=L.indexOf('G'),seen=new Int32Array(W*H).fill(-1),q=[a];seen[a]=a;
 for(let i=0;i<q.length&&seen[b]<0;i++){const u=q[i],x=u%W,z=u/W|0;for(const [dx,dz] of [[0,-1],[1,0],[0,1],[-1,0]]){const X=x+dx,Z=z+dz,v=Z*W+X;if(X<0||X>=W||Z<0||Z>=H||seen[v]>=0||g[Z][X]==='#')continue;seen[v]=u;q.push(v);}}
 if(seen[b]<0)return [];const p=[];for(let i=b;;i=seen[i]){p.push(i);if(i===a)break;}return p.reverse();}
function matsDispose(g){if(!g)return;const geometries=new Set(),materials=new Set(),textures=new Set();g.traverse(o=>{if(o.isInstancedMesh)o.dispose();if(o.geometry)geometries.add(o.geometry);if(o.material)for(const m of [].concat(o.material))materials.add(m);});
 for(const m of materials){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose()}for(const t of textures)t.dispose();for(const x of geometries)x.dispose();g.removeFromParent();}
// Authored landmarks plus seeded, tiered, nonuniform groves. The clear gap at the far abutment
// is deliberate; the treeline wraps around the viewer instead of forming stand-up rows.
const anchors=[
 ['cherry',11.65,5.28,6.85,'hero'],['cherry',14.2,3.15,4.45,'near'],['cherry',8.8,1.1,4.42,'near'],
 ['cherry',23.5,4.85,4.7,'hero'],['cherry',26.45,3.1,4.16,'near'],['cherry',33.8,5.5,8.25,'hero'],
 ['cherry',40,7.0,8.9,'hero'],['cherry',48,4.4,7.3,'near'],['cherry',58.2,6.24,8.5,'near'],
 ['pine',32.6,.6,11.85,'hero'],['pine',10.5,-1.5,8.15,'hero'],['pine',26.1,-4.25,6.2,'near'],
 ['cherry',-3.1,5.2,7.2,'near'],['cherry',2.1,29.8,7.6,'near'],['cherry',31.2,28.1,8.3,'near'],
 ['pine',-10,-6,7.3,'far'],['pine',-.8,-4.7,7.1,'near']];
function grove(seed,quality,density){
 let state=(seed^0x45ae8f72)>>>0;const ran=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
 const out=anchors.filter((v,i)=>i<4||i===5||i===9||i===10||((i*17)%23)/23<Math.min(1,density*(quality==='low'?.72:1))).map(v=>v.slice());
 const limit=Math.min(1,Math.max(.06,density*(quality==='high'?.84:quality==='balanced'?.53:.28)));
 for(let cell=0;cell<81;cell++){
  const strip=Math.floor(cell/27),col=cell%27,x=-36+col*4.6+ran()*4.1,z=-4.5-strip*7.4-ran()*8.5;
  const select=ran(),pine=ran()<.7,h=(pine?4.5:3.6)+ran()*(pine?5.7:3.6),open=x>15&&x<22&&z>-12;
  if(select<limit&&!open)out.push([pine?'pine':'cherry',x,z,h,'far']);
 }
 return out.map(([type,x,z,height,detail],i)=>({type,x,z,y:terrainHeight(x,z)-.035,height,detail:quality==='low'?'far':detail,seed:(seed+i*97)>>>0}));
}
function rebuild(){
 if(water){water.dispose();water=null} if(trees){trees.removeFromParent();trees.userData.dispose?.()}if(land)matsDispose(land);if(bridge){bridge.removeFromParent();if(bridge.userData.dispose)bridge.userData.dispose();else matsDispose(bridge)}
 dropSector();if(worldGroup){matsDispose(worldGroup);worldGroup=null}
 const quality=profile.quality,seed=profile.seed,cheap=quality==='low';
 land=createLand(T,{seed,groundBounds:isCompact?[-7,-9,43,41]:null,quality:quality==='high'?'high':'low'}); S.add(land);
 if(isWorld512){worldGroup=worldApi.createWorld512(T,{seed,quality,terrainHeight});S.add(worldGroup);worldRoute()}
 bridge=createBridge(T,{seed,quality});S.add(bridge);
 const treesConfig=grove(seed,quality,groveDensity).filter(p=>!isCompact||(p.x>=-7&&p.x<43&&p.z>=-9&&p.z<41));
 treeCount=treesConfig.length;trees=createFoliage(T,{trees:treesConfig,seed,quality});S.add(trees);
 water=createWater(T,{scene:S,renderer,seed,quality,plants:false,...(isCompact?{xMin:-7,xMax:43}:{}),terrainHeight,reflectionStrength:reflectionGain,waveSpeed:profile.waveSpeed,rippleStrength:profile.rippleStrength});S.add(water.group);
 renderer.setPixelRatio(Math.min(devicePixelRatio,cheap?1:quality==='balanced'?1.25:1.65));renderer.shadowMap.enabled=!cheap;renderer.shadowMap.needsUpdate=true;option('data-qi',quality);view.dataset.quality=quality;view.dataset.revision=T.REVISION;drawRequested();
}
function pathLayer(){
 if(modifications)matsDispose(modifications);modifications=new T.Group();S.add(modifications);
 // Render only edits with respect to the bank/pond template. Keep decorative bridge out of route detection.
 const changes=[[],[]];for(let z=0;z<GH;z++)for(let x=0;x<GW;x++){const shore=(z+GZ<8||z+GZ>=26||x+GX>=17&&x+GX<=19),open=map.grid[z][x]!=='#';if(open!==shore)changes[open?1:0].push([GX+x+.5,GZ+z+.5]);}
 for(let k=0;k<2;k++){if(!changes[k].length)continue;const t=new T.Matrix4(),g=new T.BoxGeometry(.99,k?.17:.78,.99),m=new T.MeshStandardMaterial({color:k?0x917556:0x6b7168,roughness:.87}),i=new T.InstancedMesh(g,m,changes[k].length);
 changes[k].forEach(([x,z],j)=>i.setMatrixAt(j,t.makeTranslation(x,k?.25:.77,z)));i.receiveShadow=true;i.castShadow=true;modifications.add(i);}
 renderer.shadowMap.needsUpdate=true;
 if(grid)matsDispose(grid);if(routeLayer)matsDispose(routeLayer);const cells=new T.Group();grid=cells;S.add(grid);const N=GW*GH, geo=new T.BoxGeometry(.975,.028,.975),mat=new T.MeshBasicMaterial({transparent:true,opacity:.8,depthWrite:false}),ins=new T.InstancedMesh(geo,mat,N),tmp=new T.Matrix4(),C=new T.Color();
 for(let z=0;z<GH;z++)for(let x=0;x<GW;x++){const i=z*GW+x,v=map.grid[z][x];let y=.46;tmp.makeTranslation(x+GX+.5,y,z+GZ+.5);ins.setMatrixAt(i,tmp);ins.setColorAt(i,C.set(v==='S'?'#d2f487':v==='G'?'#ffdb8d':v==='#'?'#37424b':'#84a78f'));}cells.add(ins);grid.visible=editor;
 const p=route();routeLayer=new T.Group();S.add(routeLayer);const pts=p.map(n=>new T.Vector3(GX+n%GW+.5,.55,GZ+(n/GW|0)+.5));if(pts.length){const line=new T.Line(new T.BufferGeometry().setFromPoints(pts),new T.LineBasicMaterial({color:0xffefa0,depthTest:false}));line.renderOrder=10;routeLayer.add(line)}
 routeLayer.visible=routeOn||editor;view.dataset.routeSteps=String(p.length?p.length-1:'blocked');$('#route-summary').textContent=p.length?'Lộ trình lưới: '+(p.length-1)+' bước.':'Lộ trình bị chặn.';drawRequested();}
function cameraShot(s){if(isWorld512){const prevFar=outerKeys.has(cameraMode)||['plan','focus'].includes(cameraMode),far=outerKeys.has(s)||['plan','focus'].includes(s);if(!prevFar)worldFogNear=S.fog.density;S.fog.density=far?(['overview','plan'].includes(s)?.00085:.0042):worldFogNear;view.dataset.zone=s;option('data-world-cam',s)}orbitCustom=false;storedCamera=null;cameraMode=s;const [pos,tar]=rotations[s];aim.set(...tar);const off=new T.Vector3(...pos).sub(aim);dist=off.length();angle=Math.atan2(off.x,off.z);elev=Math.asin(off.y/dist);option('data-cam',s);drawRequested();}
let reflectionRevision=0;
function scheduleDraw(){if(!frame&&renderer)frame=requestAnimationFrame(draw)}
// Scene edits can change reflected light, geometry or visibility. Water-only
// timer ticks keep animating shader time without redrawing a static mirror.
function drawRequested(){reflectionRevision++;scheduleDraw()}
function draw(now){frame=0;if(!renderer||!water||!map)return;if(document.hidden)return;
 const w=view.clientWidth,h=view.clientHeight;if(!w||!h)return;if(renderer.domElement.clientWidth!==w||renderer.domElement.width!==Math.round(w*renderer.getPixelRatio())||renderer.domElement.height!==Math.round(h*renderer.getPixelRatio()))renderer.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();cam.position.set(aim.x+dist*Math.sin(angle)*Math.cos(elev),aim.y+dist*Math.sin(elev),aim.z+dist*Math.cos(angle)*Math.cos(elev));cam.lookAt(aim);cam.updateMatrixWorld();
 if(!paused)t+=Math.min(.125,Math.max(0,(now-(last||now))/1000));last=now;
 if(isWorld512){let k=['lookout','pass','wetland','terrace'].includes(cameraMode)?cameraMode:null;
  if(cameraMode==='focus')for(const [id,poi] of Object.entries(worldApi.WORLD512_DESTINATIONS))if(Math.hypot(aim.x-poi.x,aim.z-poi.z)<65){k=id;break}setSector(k);
  const atDistance=outerKeys.has(cameraMode)||['plan','focus'].includes(cameraMode);for(const mesh of land.children){if(/^(Eroded atmospheric massif|Atmospheric ridge)/i.test(mesh.name))mesh.visible=!atDistance}
  // Full geometry remains a single spatial world. Do not submit the local hero plants to the GPU when visiting distant sectors.
  const coreVisible=Math.abs(aim.x-17)<102&&Math.abs(aim.z-10)<102;trees.visible=coreVisible;bridge.visible=coreVisible;water.group.visible=coreVisible;view.dataset.cameraPosition=cam.position.toArray().map(v=>v.toFixed(3)).join(',');}
 const cadenceMs=profile.quality==='high'?48:75, farSector=isWorld512&&outerKeys.has(cameraMode)&&cameraMode!=='overview', rendered={reflection:()=>{if(sectorLake)sectorLake.update(t,cam,reflectionRevision);else if(!farSector&&water.group.visible)water.update(t,cam,reflectionRevision)},screen:()=>renderer.render(S,cam)};
 if(advisor?.wantsSamples()){
  const quality=profile.quality,metrics=meter.measure(rendered,{frameTime:now,cadenceMs,paused,quality,camera:cameraMode,reflectionMode:water.info.reflection,editor,routeVisible:routeOn||editor});
  const settings={verticalFov:cam.fov,exposure:renderer.toneMappingExposure,fogDensity:S.fog.density,sunIntensity:sun.intensity,hemiIntensity:hemisphere.intensity,treeCount:sectorCount||treeCount,waveSpeed:profile.waveSpeed,rippleStrength:profile.rippleStrength,reflectionMode:sectorLake?.info.reflection??(farSector?'none':water.info.reflection),reflectionSize:sectorLake?.info.reflectionSize??(farSector?0:water.info.reflectionSize??0),cameraPosition:cam.position.toArray(),cameraTarget:aim.toArray()};
  const guidance=evaluateVisualSettings({quality,view:cameraMode,settings,metrics:{drawCalls:metrics.total.calls,triangles:metrics.total.triangles}});
  advisor.update({quality,view:cameraMode,availableViews:Object.keys(rotations),settings,metrics,guidance,recommendation:recommendMapTier(metrics,{isSoftware:softwareRenderer})});
 }else{rendered.reflection();rendered.screen()}
 view.dataset.state='ready';if(!paused&&!frame&&!loopTimer)loopTimer=setTimeout(()=>{loopTimer=0;scheduleDraw()},cadenceMs);}
function setEditor(b){if(isWorld512&&worldForm){if(b){artControls?.close();if(advisor&&!advisor.element.hidden)advisor.setOpen(false)}editor=b;worldForm.setOpen(b);$('#edit').setAttribute('aria-pressed',String(b));return}if(b)artControls?.close();if(b&&advisor&&!advisor.element.hidden)advisor.setOpen(false);editor=b;$('#panel').hidden=!b;$('#edit').setAttribute('aria-pressed',String(b));if(b&&cameraMode!=='plan')cameraShot('plan');if(grid)grid.visible=b;if(routeLayer)routeLayer.visible=editor||routeOn;drawRequested();}
function togglePause(){paused=!paused;$('#pause').setAttribute('aria-pressed',String(paused));$('#pause').textContent=paused?'Chạy nước':'Dừng nước';drawRequested()}
async function readJson(f){if(!f||f.size>32768)throw Error('Tệp phải nhỏ hơn 32 KiB.');return JSON.parse((await f.text()).replace(/^\uFEFF/,''));}
function download(o,n){const url=URL.createObjectURL(new Blob([JSON.stringify(o,null,2)+'\n'],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=n;a.click();setTimeout(()=>URL.revokeObjectURL(url),4000)}
async function exportUnity3D(recipe){
 const {makeUnityScene}=await import('./quality-unity-scene.mjs');
 const packet=await makeUnityScene({recipe,baseline:worldBaseline,world:worldGroup,land,bridge,water,profile});
 const url=URL.createObjectURL(packet.zip()),a=document.createElement('a');a.href=url;a.download=packet.manifest.id+'.zip';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),4000);return packet.manifest.id;
}
function sendUnityMap(source,mode){
 if(!source)throw Error('Chưa tải xong lưới map.');
 try{
  sessionStorage.setItem('ast.unity.map/1',JSON.stringify(source));
  sessionStorage.setItem('ast.unity.mode/1',mode);
  location.assign('../production/unity.html');
 }catch{
  try{sessionStorage.removeItem('ast.unity.map/1');sessionStorage.removeItem('ast.unity.mode/1')}catch{}
  throw Error('Trình duyệt không cho chuyển trực tiếp. Lưu bản đồ JSON, rồi chọn tệp trong Xưởng sáng tạo → Gửi sang Unity.');
 }
}
async function main(){
 renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.00;renderer.outputColorSpace=T.SRGBColorSpace;renderer.shadowMap.type=T.PCFShadowMap;renderer.shadowMap.autoUpdate=false;view.append(renderer.domElement);
 meter=createMapFrameMeter(renderer);
 // Software detection is an optional hint, not a hardware or GPU timing guarantee.
 {const gl=renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info');if(ext)softwareRenderer=/swiftshader|llvmpipe|software rasterizer/i.test(String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)))}
 hemisphere=new T.HemisphereLight('#d8e5ef','#a6a899',1.22);S.add(hemisphere);sun=new T.DirectionalLight('#fff1df',2.34);sun.position.set(-7,24,21);sun.target.position.set(17,0,8);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-35,right:35,top:32,bottom:-32,near:1,far:120});sun.shadow.camera.updateProjectionMatrix();sun.shadow.bias=-.00028;sun.shadow.normalBias=.025;S.add(sun,sun.target);
 const skyg=new T.SphereGeometry(180,24,16),skym=new T.ShaderMaterial({side:T.BackSide,depthWrite:false,uniforms:{hi:{value:new T.Color('#8aa2b0')},lo:{value:new T.Color('#c8ceca')}},vertexShader:'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec3 d; uniform vec3 hi,lo; void main(){vec3 n=normalize(d);float h=smoothstep(-.02,.65,n.y);vec3 c=mix(lo,hi,h);gl_FragColor=vec4(c,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'});const sky=new T.Mesh(skyg,skym);sky.renderOrder=-10;S.add(sky);
 // Keep profile settings and editable movement data separate. Neither input executes code.
 const cfgR=await fetch('../../examples/map3d/viewer-config.json');if(!cfgR.ok)throw Error('Thiếu thông tin preset.');const cfg=await cfgR.json();
 if(cfg.schema!=='ast.map3d.viewer/1'||!['lotus','lotus512','lotus50'].includes(cfg.world))throw Error('Preset không được hỗ trợ.');
 const requested=location.hash.slice(1);
 const selected=['lotus','lotus50','lotus512','dao-nguyen'].includes(requested)?requested:cfg.world;
 isCompact=selected==='lotus50'||selected==='dao-nguyen';if(isCompact){cam.fov=45;GW=GH=50;GX=-7;GZ=-9;view.dataset.worldSize='50x50';view.dataset.worldBounds='-7,-9;43,41';view.dataset.cellSize='1';Object.assign(rotations,{shore:[[12.4,2.23,26.8],[18,.7,8]],wide:[[-2,13,37],[18,.6,13]],plan:[[18,66,16.001],[18,0,16]]});}
 isWorld512=selected==='lotus512';
 if(isWorld512){
  [worldApi,wetApi]=await Promise.all([import('./quality-world512.mjs'),import('./quality-wetland512.mjs')]);Object.assign(rotations,worldApi.WORLD512_VIEWS);rotations.overview=[[431,435,431],[16,2,16]];const [gridMod,wr]=await Promise.all([import('./quality-grid512.mjs'),fetch('../../examples/map3d/lotus512.json')]);if(!wr.ok)throw Error('Thiếu công thức 512 m.');worldMap=await wr.json();worldBaseline=worldMap;cam.far=1800;sky.scale.setScalar(7);document.body.classList.add('world512');$('#world-nav').hidden=false;view.dataset.worldSize='512x512';view.dataset.cellSize='8';view.dataset.worldBounds='-240,-240;272,272';const css=document.createElement('link');css.rel='stylesheet';css.href='./quality-grid512.css';document.head.append(css);
  worldForm=gridMod.mountWorldGrid($('#world-grid'),{recipe:worldMap,onSendUnity:r=>sendUnityMap(r,'plan512'),onExport3D:exportUnity3D,onChange:r=>{worldMap=r;if(worldForm){$('#map-title').textContent=r.name;worldRoute()}},onFocus:({x,z})=>{setEditor(false);const h=worldSurface(x,z);rotations.focus=[[x+12,h+10,z+14],[x,h+1,z]];cameraShot('focus');orbitCustom=true;view.dataset.zone='focus';S.fog.density=.0042;}});
  worldForm.setOpen(false);$('#world-grid').addEventListener('worldgridclose',()=>{editor=false;$('#edit').setAttribute('aria-pressed','false')});for(const b of all('[data-world-cam]'))b.onclick=()=>{setEditor(false);cameraShot(b.dataset.worldCam)};
 }
 const [sceneR,mapR]=await Promise.all([fetch('../../examples/map3d/'+((isWorld512||isCompact)?'lotus512-profile.json':'lotus-style.json')),fetch('../../examples/map3d/'+(isCompact?'lotus50.json':'lotus.json'))]);if(!sceneR.ok||!mapR.ok)throw Error('Thiếu tệp cấu hình mẫu.');profile=strictProfile(await sceneR.json());map=strictRecipe(await mapR.json());
 $('#map-title').textContent=isWorld512?worldMap.name:map.name;$('#speed').value=profile.waveSpeed;$('#ripple').value=profile.rippleStrength;option('data-brush',brush);rebuild();if(isWorld512)worldRoute();else pathLayer();cameraShot('shore');
 advisor=createQualityAdvisor($('#advisor'),{onQuality:q=>{if(q!==profile.quality&&['low','balanced','high'].includes(q)){profile.quality=q;rebuild()}},onView:v=>{if(Object.hasOwn(rotations,v)){if(v!=='plan')setEditor(false);cameraShot(v)}},onOpen:()=>{meter.clear();drawRequested()},onApply:a=>{if(a?.type!=='appearance'||!['waveSpeed','rippleStrength'].includes(a.key)||!Number.isFinite(a.value)||a.value<0||a.value>2)return;profile[a.key]=a.value;$(a.key==='waveSpeed'?'#speed':'#ripple').value=a.value;water.setParameters({[a.key]:a.value});sectorLake?.setParameters?.({[a.key]:a.value});drawRequested()}});
 $('#toggle-advisor').onclick=()=>{artControls?.close();if(advisor.element.hidden&&editor)setEditor(false);advisor.setOpen(advisor.element.hidden)};
 const artValues=()=>({seed:profile.seed,density:groveDensity,exposure:renderer.toneMappingExposure,sunIntensity:sun.intensity,hemiIntensity:hemisphere.intensity,fogDensity:S.fog.density,reflectionStrength:reflectionGain,waveSpeed:profile.waveSpeed,rippleStrength:profile.rippleStrength,fov:cam.fov});
 const eye=()=>[aim.x+dist*Math.sin(angle)*Math.cos(elev),aim.y+dist*Math.sin(elev),aim.z+dist*Math.cos(angle)*Math.cos(elev)];
 const snapCamera=()=>storedCamera?{...storedCamera,position:storedCamera.position.slice(),target:storedCamera.target.slice(),fov:cam.fov}:{view:isWorld512&&orbitCustom?'world-custom':isWorld512&&cameraMode==='plan'?'world-plan':orbitCustom?'custom':cameraMode,position:eye().map(n=>Number(n.toFixed(7))),target:aim.toArray().map(n=>Number(n.toFixed(7))),fov:cam.fov};
 const loadArt=(input,{keepCamera=false}={})=>{
   const {preset:p,cameraAction}=planArtApplication(input,{world512:isWorld512,keepCamera});
   const geometryChanged=profile.seed!==p.seed||profile.quality!==p.quality||groveDensity!==p.density;
   profile={...profile,seed:p.seed,quality:p.quality,waveSpeed:p.water.waveSpeed,rippleStrength:p.water.rippleStrength};
   groveDensity=p.density;reflectionGain=p.water.reflectionStrength;
   renderer.toneMappingExposure=p.lighting.exposure;sun.intensity=p.lighting.sunIntensity;
   hemisphere.intensity=p.lighting.hemiIntensity;S.fog.density=p.lighting.fogDensity;
   $('#ripple').value=profile.rippleStrength;$('#speed').value=profile.waveSpeed;
   if(cameraAction==='apply'){
    const C=p.camera,V=new T.Vector3(...C.position);cam.fov=C.fov;aim.fromArray(C.target);V.sub(aim);
    dist=V.length();angle=Math.atan2(V.x,V.z);elev=Math.asin(V.y/dist);
    cameraMode=C.view==='world-plan'?'plan':C.view==='world-custom'?'focus':C.view==='custom'?'shore':C.view;
    orbitCustom=['custom','world-custom'].includes(C.view);
    storedCamera={...C,position:C.position.slice(),target:C.target.slice()};
    option('data-cam',orbitCustom?'custom':cameraMode);
    if(isWorld512){view.dataset.zone=cameraMode;option('data-world-cam',cameraMode)}
   }
   meter.clear();t=2;last=0;
   if(geometryChanged)rebuild();
   else{water.setParameters(p.water);sectorLake?.setParameters?.(p.water)}
   drawRequested();return cameraAction;
 };
 const adjustArt=(key,v)=>{const bounds={seed:[0,2147483647],density:[.45,1.35],exposure:[.75,1.35],sunIntensity:[1.2,3.5],hemiIntensity:[.7,2.2],fogDensity:[.0004,.028],reflectionStrength:[0,1.5],waveSpeed:[0,2],rippleStrength:[0,2],fov:[35,70]};const b=bounds[key];if(!b||!Number.isFinite(v)||v<b[0]||v>b[1]||key==='seed'&&!Number.isInteger(v))throw Error('Thông số ngoài giới hạn.');
   switch(key){case 'seed':profile.seed=v;rebuild();break;case 'density':groveDensity=v;rebuild();break;case 'sunIntensity':sun.intensity=v;break;case 'hemiIntensity':hemisphere.intensity=v;break;case 'fogDensity':S.fog.density=v;break;case 'exposure':renderer.toneMappingExposure=v;break;case 'fov':cam.fov=v;break;case 'reflectionStrength':reflectionGain=v;water.setParameters({[key]:v});sectorLake?.setParameters?.({[key]:v});break;default:profile[key]=v;$(key==='waveSpeed'?'#speed':'#ripple').value=v;water.setParameters({[key]:v});sectorLake?.setParameters?.({[key]:v})}meter.clear();drawRequested()};
 artControls=installArtControls(document,{capture:name=>captureArtPreset({name,profile,settings:artValues(),camera:snapCamera()}),apply:loadArt,adjust:adjustArt,settings:artValues,notify:say,open:()=>{if(editor)setEditor(false);if(!advisor.element.hidden)advisor.setOpen(false)}});
 if(isWorld512||isCompact){
   const response=await fetch('../../examples/map3d/dao-nguyen.art.json');
   if(!response.ok)throw Error('Thiếu preset mỹ thuật Đào Nguyên được đóng gói sẵn.');
   const builtin=await response.json();
   loadArt(builtin,{keepCamera:true});
   view.dataset.artPreset='dao-nguyen';view.dataset.artSeed=String(profile.seed);
   const resetArt=$('#builtin-art');resetArt.hidden=false;resetArt.onclick=()=>{
    loadArt(builtin,{keepCamera:true});artControls?.close();say('Đã áp dụng mỹ thuật Đào Nguyên. Giữ nguyên góc máy và lưới bản đồ.');
   };
 }
 const canvas=renderer.domElement;canvas.tabIndex=0;canvas.setAttribute('aria-label','Hồ sen 3D, kéo để xoay, phím F để ẩn hoặc hiện giao diện.');
 const paint=e=>{if(isWorld512||!editor)return;const b=canvas.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2),cam);if(!ray.ray.intersectPlane(plane,hit))return;const x=Math.floor(hit.x-GX),z=Math.floor(hit.z-GZ);if(x<0||z<0||x>=GW||z>=GH)return;const g=map.grid.map(l=>l.split(''));const orig=g[z][x];if(orig===brush)return;if(orig==='G'||orig==='S'){say('Hãy dời điểm đánh dấu trước.');return;}if(brush==='S'||brush==='G')for(const a of g){const k=a.indexOf(brush);if(k>=0)a[k]='.';}g[z][x]=brush;map.grid=g.map(a=>a.join(''));pathLayer();say('Đã sửa ô '+x+', '+z+'.');};
 canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,mx:e.clientX,my:e.clientY,moved:false};});canvas.addEventListener('pointermove',e=>{if(drag?.id!==e.pointerId)return;if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>4)drag.moved=true;if(drag.moved){orbitCustom=true;storedCamera=null;meter.clear();angle-=(e.clientX-drag.mx)*.0055;elev=clamp(elev+(e.clientY-drag.my)*.004,-.08,1.565);drawRequested();}drag.mx=e.clientX;drag.my=e.clientY;});canvas.addEventListener('pointerup',e=>{if(drag?.id===e.pointerId){if(!drag.moved)paint(e);drag=null}});canvas.addEventListener('pointercancel',()=>drag=null);canvas.addEventListener('wheel',e=>{e.preventDefault();orbitCustom=true;storedCamera=null;dist=clamp(dist*Math.exp(clamp(e.deltaY,-300,300)*.0014),1.6,isWorld512?1200:94);drawRequested()},{passive:false});
 for(const b of all('[data-cam]'))b.onclick=()=>{if(b.dataset.cam!=='plan')setEditor(false);cameraShot(b.dataset.cam);};
 for(const b of all('[data-qi]'))b.onclick=()=>{if(profile.quality===b.dataset.qi)return;profile.quality=b.dataset.qi;rebuild();};
 for(const b of all('[data-brush]'))b.onclick=()=>{brush=b.dataset.brush;option('data-brush',brush)};
 $('#pause').onclick=togglePause;$('#clean').onclick=clean;$('#reveal').onclick=clean;$('#edit').onclick=()=>setEditor(!editor);$('#return').onclick=()=>{setEditor(false);cameraShot('shore');};$('#route').onclick=()=>{routeOn=!routeOn;$('#route').setAttribute('aria-pressed',String(routeOn));if(isWorld512){if(worldRouteLayer)worldRouteLayer.visible=routeOn}else if(routeLayer)routeLayer.visible=editor||routeOn;drawRequested()};
 if(isCompact){$('#unity-send').hidden=true;$('#unity-send').disabled=true;}$('#unity-send').onclick=()=>{if(isCompact)return;try{sendUnityMap(map,'lotus');}catch(e){say(e.message);}};
 $('#save-recipe').onclick=()=>download(map,'ast-lotus.map3d.json');$('#save-style').onclick=()=>download(profile,'ast-lotus.scene.json');
 for(const id of ['#recipe','#style-file'])$(id).addEventListener('change',async e=>{try{const o=await readJson(e.target.files[0]);if(id==='#recipe'){map=strictRecipe(o);$('#map-title').textContent=map.name;pathLayer();say('Đã mở lại bản đồ.')}else{profile=strictProfile(o);$('#ripple').value=profile.rippleStrength;$('#speed').value=profile.waveSpeed;rebuild();say('Đã áp dụng cấu hình cảnh.')}}catch(err){say(err.message)}e.target.value='';});
 for(const [id,k] of [['#speed','waveSpeed'],['#ripple','rippleStrength']])$(id).oninput=e=>{profile[k]=Number(e.target.value);water.setParameters({[k]:profile[k]});sectorLake?.setParameters?.({[k]:profile[k]});drawRequested();};
 window.addEventListener('keydown',e=>{if(e.key.toLowerCase()==='f'&&!['INPUT','SELECT'].includes(e.target.tagName))clean();if(e.key==='Escape'){document.body.classList.remove('clean');setEditor(false);artControls?.close();}});document.addEventListener('visibilitychange',drawRequested);new ResizeObserver(drawRequested).observe(view);
 if(isCompact){const terrainMesh=land.getObjectByName('Meadow, alluvial banks and submerged bed');terrainMesh.geometry.computeBoundingBox();const box=terrainMesh.geometry.boundingBox;view.dataset.terrainBounds=[box.min.x,box.min.z,box.max.x,box.max.z].join(',');view.dataset.treeCount=String(treeCount);view.dataset.routeSteps=String(route().length-1);const p=new URLSearchParams(location.search);if(Object.hasOwn(rotations,p.get('shot')))cameraShot(p.get('shot'));}
 if(new URLSearchParams(location.search).get('clean')==='1')document.body.classList.add('clean');drawRequested();
}
main().catch(e=>{view.dataset.state='error';say('Không thể dựng cảnh WebGL2: '+e.message);console.error(e)});