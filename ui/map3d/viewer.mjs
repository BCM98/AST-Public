import * as T from "../../vendor/three/build/three.module.js";

const $ = s => document.querySelector(s);
const stat = $("#map-status"), stats = $("#map-stats"), editStat = $("#edit-status"), view = $("#viewport");
const scene = new T.Scene();
scene.background = new T.Color("#7e9aab");
scene.fog = new T.FogExp2("#899cae", .019);
const camera = new T.PerspectiveCamera(40, 1, .06, 350);
const mat = (c, r=.9, m=0) => new T.MeshStandardMaterial({color:c,roughness:r,metalness:m});
const dry = ["#625852","#6e665c","#7c7060","#8a7e6c","#59605e","#747b72"].map(c=>mat(c));
const walk = ["#818881","#7b837b","#929188","#828177","#919785","#687572"].map(c=>mat(c));
const rock = ["#444e54","#4e5b60","#59656a","#677279","#5c676a","#6b7779"].map(c=>mat(c));
const pitch = ["#305350","#395a53","#48635a","#526552"].map(c=>mat(c));
const bronze = mat("#aa6c44",.45,.48), dark = mat("#2c3938"), stair = mat("#877f69");
const shade = mat("#3d4a4d"), edging = mat("#7d7567"), snow = mat("#b7bab0");
const flame = new T.MeshBasicMaterial({color:"#ffc579"});
const startMat = new T.MeshBasicMaterial({color:"#95e6ca"}), goalMat = new T.MeshBasicMaterial({color:"#ffd392"});
const routeMat = new T.MeshBasicMaterial({color:"#c1ffe3",transparent:true,opacity:.94,depthWrite:false});
const terrainMat = new T.MeshStandardMaterial({vertexColors:true,roughness:1,flatShading:true});
const unit = new T.BoxGeometry(), ring = new T.TorusGeometry(.31,.021,7,30), lampGeo = new T.OctahedronGeometry(.095,0);
const ledgeRock = new T.DodecahedronGeometry(1,0);
const pineGeo = new T.ConeGeometry(1,1,6);
const reusable = new Set([unit,ring,lampGeo,ledgeRock,pineGeo]);
const temp = new T.Object3D();
const clamp = (n,a,b) => Math.min(b,Math.max(a,n));
const pick = (a, t) => a[Math.abs(t)%a.length];
const mix = (a,b,t)=>a+(b-a)*t;
let renderer, world, routeLayer, map, path, edit=null, az=.58, altitude=.58, distance=36, target=[0,0,0], shot="wide", showRoute=false;
let pending=false, gesture=null, renderedWidth=0, renderedHeight=0;
let worldDecor, ornaments, cells;
try {
 renderer = new T.WebGLRenderer({antialias:true,powerPreference:"high-performance"});
 renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
 renderer.shadowMap.enabled=true;
 renderer.shadowMap.type=T.PCFShadowMap;
 renderer.toneMapping=T.ACESFilmicToneMapping;
 renderer.toneMappingExposure=1.27;
 renderer.outputColorSpace=T.SRGBColorSpace;
 renderer.domElement.tabIndex=0;
 renderer.domElement.setAttribute("aria-label","Bản đồ 3D. Dùng phím mũi tên để xoay; chọn công cụ và nhấp vào một ô để sửa.");
 view.append(renderer.domElement);
} catch {
 stat.textContent="Cần trình duyệt có WebGL 2 để mở bản đồ.";
}
const hemisphere=new T.HemisphereLight("#e1ecff","#555953",2.04);
scene.add(hemisphere);
const sun=new T.DirectionalLight("#ffc890",3.15);
sun.position.set(-17,22,11);
sun.castShadow=true;
sun.shadow.mapSize.set(2048,2048);
sun.shadow.bias=-.00022;
sun.shadow.normalBias=.024;
scene.add(sun,sun.target);
const rim=new T.DirectionalLight("#c4e2fa",1.05);
rim.position.set(3,10,-16);scene.add(rim);
const skyGeo=new T.SphereGeometry(180,40,22);
const sky=new T.Mesh(skyGeo,new T.ShaderMaterial({
 side:T.BackSide,depthWrite:false,
 uniforms:{high:{value:new T.Color("#38546a")},mid:{value:new T.Color("#7693a2")},horizon:{value:new T.Color("#c7a995")}},
 vertexShader:"varying vec3 p; void main(){p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
 fragmentShader:"varying vec3 p; uniform vec3 high,mid,horizon; void main(){vec3 d=normalize(p); float h=max(d.y,0.); vec3 c=mix(horizon,mid,smoothstep(.0,.26,h)); c=mix(c,high,smoothstep(.14,.64,h)); float s=pow(max(dot(d,normalize(vec3(-.55,.42,-.72))),0.),18.); gl_FragColor=vec4(c+vec3(.14,.09,.04)*s,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}"
}));
scene.add(sky);

function validate(raw){
 if(!raw || typeof raw!=="object" || Object.keys(raw).length!==4 || raw.schema!=="ast.map3d/1" || typeof raw.name!=="string" || !raw.name||[...raw.name].length>80 || /[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/u.test(raw.name) || /^\p{White_Space}|\p{White_Space}$/u.test(raw.name) ||
   typeof raw.cell_size!=="number" || !Number.isFinite(raw.cell_size) || raw.cell_size<.01 || raw.cell_size>100 ||
   !Array.isArray(raw.grid) || raw.grid.length<1 || raw.grid.length>64 ||
   typeof raw.grid[0]!=="string" || !raw.grid[0].length || raw.grid[0].length>64 ||
   raw.grid[0].length*raw.grid.length>4096 || raw.grid.some(r=>typeof r!=="string" || r.length!==raw.grid[0].length || !/^[#.SG]+$/.test(r))){
   throw Error("Recipe phải có schema ast.map3d/1, tên, cỡ ô hợp lệ và lưới chữ nhật # . S G.");
 }
 const grid=raw.grid.map(r=>[...r]);const joined=raw.grid.join("");
 if(joined.split("S").length!==2||joined.split("G").length!==2)throw Error("Cần đúng một điểm bắt đầu S và một đích G.");
 return {schema:raw.schema,name:raw.name,cell_size:raw.cell_size,grid};
}
function points(){const a=[];for(let r=0;r<map.grid.length;r++)for(let c=0;c<map.grid[r].length;c++)if("SG".includes(map.grid[r][c]))a[map.grid[r][c]]= [r,c];return a;}
function route(){
 const ends=points(), A=ends.S, B=ends.G, rows=map.grid.length, cols=map.grid[0].length;
 const flat=(r,c)=>r*cols+c, start=flat(...A), end=flat(...B);
 const pred=new Int32Array(rows*cols).fill(-1), queue=[start];pred[start]=start;
 for(let i=0;i<queue.length && pred[end]===-1;i++){
  const at=queue[i],r=Math.floor(at/cols),c=at%cols;
  for(const [dr,dc] of [[-1,0],[0,1],[1,0],[0,-1]]){
   const rr=r+dr,cc=c+dc,n=flat(rr,cc);
   if(rr<0||cc<0||rr>=rows||cc>=cols||pred[n]!==-1||map.grid[rr][cc]==="#")continue;
   pred[n]=at;queue.push(n);
  }
 }
 if(pred[end]===-1)return [];
 const out=[];for(let at=end;at!==start;at=pred[at])out.push([Math.floor(at/cols),at%cols]);
 out.push(A);return out.reverse();
}
function box(parent,m,x,y,z,w,h,d,shadow=true){
 const o=new T.Mesh(unit,m);o.position.set(x,y,z);o.scale.set(w,h,d);o.castShadow=shadow;o.receiveShadow=true;parent.add(o);return o;
}
function collective(parent,m,shapes,shadow){
 if(!shapes.length)return;
 const o=new T.InstancedMesh(unit,m,shapes.length);
 for(let i=0;i<shapes.length;i++){
  const [x,y,z,w,h,d]=shapes[i];temp.position.set(x,y,z);temp.scale.set(w,h,d);temp.updateMatrix();o.setMatrixAt(i,temp.matrix);
 }
 o.instanceMatrix.needsUpdate=true;o.castShadow=shadow;o.receiveShadow=true;parent.add(o);
}
function mesh(parent,geo,m,x,y,z,sx=1,sy=1,sz=1,cast=true){
 const o=new T.Mesh(geo,m);o.position.set(x,y,z);o.scale.set(sx,sy,sz);o.castShadow=cast;o.receiveShadow=true;parent.add(o);return o;
}
function dispose(group){
 if(!group)return;
 const geo=new Set(), inst=new Set();
 group.traverse(o=>{if(o.geometry&&!reusable.has(o.geometry))geo.add(o.geometry);if(o.isInstancedMesh)inst.add(o);});
 for(const a of inst)a.dispose();for(const a of geo)a.dispose();
 group.removeFromParent();
}
function etch(p,x,z,isGoal){
 box(p,pick(dry,isGoal?2:4),x,.027,z,.76,.052,.76);
 mesh(p,ring,isGoal?goalMat:startMat,x,.073,z).rotation.x=-Math.PI/2;
 box(p,isGoal?goalMat:startMat,x,.067,z,.12,.032,.12,false).rotation.y=Math.PI/4;
}
function lantern(p,x,y,z,s=1){
 box(p,dark,x,y+.31*s,z,.08*s,.62*s,.09*s);box(p,edging,x,y+.02*s,z,.26*s,.055*s,.23*s);
 box(p,bronze,x,y+.48*s,z,.18*s,.065*s,.18*s);
 mesh(p,lampGeo,flame,x,y+.57*s,z,.86*s,1.3*s,.86*s,false);
 box(p,dark,x,y+.68*s,z,.19*s,.05*s,.19*s).rotation.y=Math.PI/4;
}
function pillars(p,x,z,h=2.8){
 box(p,edging,x,.12,z,.53,.24,.53);box(p,pick(dry,1),x,h/2,z,.36,h,.36);
 box(p,dry[3],x,h-.22,z,.42,.105,.42);box(p,dark,x,h-.07,z,.59,.16,.58);box(p,bronze,x,h+.035,z,.49,.08,.49);
}
function roof(p,x,y,z,width,depth,rise){
 // Adjacent slate courses meet at the same edge; no overlapping coplanar bands.
 const steps=9;
 const edge=t=>width*(1+.14*Math.pow(t,3))*.5;
 const height=t=>y+rise*(1-t*t*.52-t*.48);
 for(const s of [-1,1])for(let k=0;k<steps;k++){
  const a=k/steps,b=(k+1)/steps,xa=edge(a),xb=edge(b);
  const za=z+s*a*depth/2,zb=z+s*b*depth/2,ya=height(a),yb=height(b);
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute([x-xa,ya,za,x+xa,ya,za,x-xb,yb,zb,x+xb,yb,zb],3));
  g.setIndex(s>0?[0,2,1,1,2,3]:[0,1,2,1,3,2]);g.computeVertexNormals();
  mesh(p,g,pick(pitch,k),0,0,0);
  if(k===steps-1)box(p,bronze,x,y-.052,z+s*(depth/2+.01),xb*2+.06,.09,.105);
 }
 box(p,dark,x,y+rise+.03,z,width+.35,.15,.21);
 for(const sign of [-1,1]){
  const e=box(p,bronze,x+sign*(width/2+.15),y+rise+.13,z,.61,.1,.17);e.rotation.z=.36*sign;
 }
}
function terrain(parent,W,H){
 const scale=Math.max(W,H);
 const w=scale*2.33, d=scale*2.18;
 // Mountain peaks are behind and beside the site so the entry remains clear.
 const peaks=[[-.16,-1.44,1.02,.32],[.51,-1.31,.72,.29],[.98,-.88,1.00,.34],
 [.54,-.83,.52,.21],[-.62,-1.23,.80,.35],[-1.10,-.89,1.18,.31],[-.88,-.48,.55,.29],
 [1.40,-1.12,1.34,.52],[-1.47,-1.41,1.28,.53],[-1.28,.02,.66,.29]];
 const geo=new T.PlaneGeometry(w*1.65,d*1.70,72,72);geo.rotateX(-Math.PI/2);
 const a=geo.attributes.position,col=[];
 const terrainCols=[new T.Color("#536568"),new T.Color("#566f72"),new T.Color("#849296"),new T.Color("#b3b8b2")];
 for(let i=0;i<a.count;i++){
  const x=a.getX(i),zz=a.getZ(i),z=zz-scale*.5;
  const neg=Math.min(1,Math.max(0,(Math.hypot(x/1.03,z)-scale*.57)/(scale*.34)));
  let elev=0;
  for(const [px,pz,ph,spread] of peaks){
   const u=(x/scale-px)/spread,v=(z/scale-pz)/spread;
   elev=Math.max(elev,ph*Math.exp(-(u*u+v*v)*1.64));
  }
  const grit=(Math.sin(3.3*x+2.1*z)+Math.cos(2.3*x-4.2*z)+.55*Math.sin(x*5.2+z*1.85))*.28;
  const height=-scale*.34+elev*scale*.82*neg+grit*neg;
  a.setY(i,height);a.setZ(i,z);
  const band=clamp(height/(scale*.37)+.65,0,1)*3, k=Math.min(2,Math.floor(band));
  const color=terrainCols[k].clone().lerp(terrainCols[k+1],band-k).multiplyScalar(.9+.14*Math.sin(x*.93+z*.87)**2);
  col.push(color.r,color.g,color.b);
 }
 geo.setAttribute("color",new T.Float32BufferAttribute(col,3));geo.computeVertexNormals();
 parent.add(new T.Mesh(geo,terrainMat));
 // Build corniced dark-stone terrace and a thin apron outside the walkable grid.
 box(parent,shade,W/2,-1.03,H/2,W+.94,1.92,H+1.22);
 box(parent,rock[3],W/2,-.20,H/2,W+.81,.24,H+1.05);
 box(parent,rock[2],W/2,-.47,H/2,W+1.21,.26,H+1.33);
 box(parent,rock[0],W/2,-1.60,H/2,W-.03,.32,H-.12);
 const border=[[0,0],[W,0],[0,H],[W,H]];
 for(const [x,z] of border){
  const cap=mesh(parent,ledgeRock,rock[1],x,-1.61,z,1.35,1.45,1.35);cap.rotation.y=x*.73+z;
 }
 // Base vanishes into rising stone faces instead of a floating flat slab.
 for(let n=0;n<45;n++){
  const ax=(n*2.3073)%(W+.66)-.33, az=(n*1.524)%(H+.64)-.32;
  const edges=[[ax,-.27],[ax,H+.18],[-.24,az],[W+.30,az]];
  const [x,z]=edges[n%4], tall=.67+(n*77%23)/35;
  const o=mesh(parent,ledgeRock,pick(rock,n),x,-2.35-(n%3)*.28,z,.54+(n%4)*.14,tall*1.8,.58);o.rotation.y=n*1.81;
 }
 for(let i=0;i<8;i++)box(parent,pick(rock,i),W/2,-.19-i*.235,H+.28+i*.29,Math.min(2.93,W),.32,.56);
}
function fir(p,x,y,z,s,n){
 const color=pick(pitch,n);
 box(p,dry[0],x,y+.36*s,z,.1*s,.72*s,.1*s);
 for(let k=0;k<4;k++){
  const o=mesh(p,pineGeo,color,x,y+(k*.25+.48)*s,z,(.47-k*.088)*s,.74*s,(.47-k*.088)*s);
  o.rotation.y=n+k*.32;
 }
}
function decor(){
 const {width:W,height:H}=dims();
 worldDecor=new T.Group();world.add(worldDecor);
 ornaments=new T.Group();worldDecor.add(ornaments);
 const large=Math.min(W,H)>=8;
 if(large){
  terrain(worldDecor,W,H);
  // Center terrain beneath its map; stage decor is out of range of the tested ray.
  const terrainMesh=worldDecor.children.find(o=>o.geometry?.type==="PlaneGeometry");if(terrainMesh)terrainMesh.position.set(W/2,0,H/2);
  for(let i=0;i<14;i++){
   const x=i%2===0?-.85:W+.92,z=2+(i*.57)%(H-3)+i*.34;
   if(z<H-.6)fir(worldDecor,x,-.48,z,.68+(i%3)*.38,i);
  }
  // The front gate spans the open entry and leaves navigable floor underneath.
  const center=W/2, frontZ=H-.18, gap=Math.min(1.64,(W-2)*.34);
  for(const sign of [-1,1]){pillars(ornaments,center+sign*gap,frontZ,2.25);lantern(ornaments,center+sign*(gap+.48),0,frontZ-.46,1.28);}
  box(ornaments,dry[2],center,2.33,frontZ,2*gap+.78,.24,.7);
  roof(ornaments,center,2.51,frontZ,2*gap+.98,1.42,.47);
  // Temple columns and roof sit at the back; the roof is ornamental, not an editor hitbox.
  const templeZ=2.95, half=Math.min(2.8,(W-2)*.3), depth=Math.min(2.28,(H-3)*.3);
  for(const sign of [-1,1])box(ornaments,dry[2],center+sign*(half-.22),.075,templeZ,.92,.15,depth*2+.4);
  for(const u of [-1,1])for(const q of [-1,1]){
   pillars(ornaments,center+u*half,templeZ+q*depth,3.06);
   if(q>0)lantern(ornaments,center+u*(half+.44),.02,templeZ+depth+.44,1.42);
  }
  for(const u of [-1,1]){
   pillars(ornaments,center+u*half*.41,templeZ-depth,2.99);
   box(ornaments,dry[5],center+u*(half-.63),1.36,templeZ-depth,1.31,2.53,.29);
  }
  box(ornaments,dry[2],center,3.07,templeZ,half*2+.5,.31,depth*2+.32);
  roof(ornaments,center,3.27,templeZ,half*2+.93,depth*2+.82,1.17);
  roof(ornaments,center,4.26,templeZ+.17,half*1.10,depth*1.09,.64);
  for(const q of [-1,1])for(const r of [7,10,13,16])if(r<H-2){
   const x=W/2+q*Math.min(W*.245,4.36);lantern(ornaments,x,.02,r+.38,.75);
   if(r%3===1){const b=mesh(ornaments,ledgeRock,rock[2],x+q*.84,.19,r-.31,.46,.29,.41);b.rotation.y=r;}
  }
 }else{box(worldDecor,shade,W/2,-.37,H/2,W+.35,.68,H+.39);}
}
function dims(){return {width:map.grid[0].length,height:map.grid.length};}
function drawCells(){
 dispose(cells);cells=new T.Group();world.add(cells);
 const fs=walk.map(()=>[]), ws=dry.map(()=>[]);
 for(let r=0;r<map.grid.length;r++)for(let c=0;c<map.grid[r].length;c++){
  const x=c+.5,z=r+.5,v=map.grid[r][c], id=(r*27+c*47+r*c*15)%6;
  fs[id].push([x,-.05,z,.977,.1,.977]);
  if(v==="#"){
   ws[id].push([x,.381,z,.97,.762,.97],[x,.823,z,.911,.118,.933],[x,.075,z,.994,.145,.985]);
   for(const q of [-1,1]){ws[(id+2)%6].push([x+q*.235,.543,z+.489,.41,.14,.032]);ws[(id+4)%6].push([x-.489,.19,z+q*.235,.032,.159,.41]);}
  }
  if(v==="S"||v==="G")etch(cells,x,z,v==="G");
 }
 for(let i=0;i<walk.length;i++){collective(cells,walk[i],fs[i],false);collective(cells,dry[i],ws[i],true);}
 dispose(routeLayer);routeLayer=new T.Group();world.add(routeLayer);
 path=route();
 for(let i=1;i<path.length;i++){
  const [r,c]=path[i-1],[u,v]=path[i];
  box(routeLayer,routeMat,(c+v+1)/2,.046,(r+u+1)/2,c===v?.055:1,.022,r===u?.055:1,false);
 }
 routeLayer.visible=showRoute;
 let walls=map.grid.reduce((n,r)=>n+r.filter(v=>v==="#").length,0);
 stat.textContent=path.length?"Có đường đi · "+(path.length-1)+" bước":"Không có đường nối từ bắt đầu đến đích";
 view.dataset.routeSteps=path.length?String(path.length-1):"blocked";
 view.dataset.rows=map.grid.length;view.dataset.cols=map.grid[0].length;
 stats.textContent=dims().width+" × "+dims().height+" ô / "+map.cell_size+" m mỗi ô / "+walls+" vật cản";
 render();
}
function apply(raw){
 map=validate(raw);dispose(world);cells=null;routeLayer=null;
 world=new T.Group();world.scale.setScalar(map.cell_size);scene.add(world);
 const {width:W,height:H}=dims(), s=map.cell_size, size=Math.max(W,H)*s;
 scene.fog.density=.21/size;
 sun.position.set(-size*.7,size*1.1,size*.4);sun.target.position.set(W*s/2,0,H*s/2);
 Object.assign(sun.shadow.camera,{left:-size*.78,right:size*.78,top:size*.78,bottom:-size*.78,near:Math.max(.002,size*.04),far:size*3.6});
 sun.shadow.camera.updateProjectionMatrix();sun.shadow.normalBias=s*.027;
 camera.near=Math.max(.001,s*.038);camera.far=Math.max(400*s,size*15);camera.updateProjectionMatrix();
 sky.scale.setScalar(Math.min(camera.far*.63,size*6)/180);
 $("#map-title").textContent=map.name;setEdit(null);
 decor();drawCells();preset("wide");
}
function preset(which){
 if(!map)return;
 const {width:W,height:H}=dims(),s=map.cell_size,L=Math.max(W,H);
 shot=which; if(ornaments)ornaments.visible=which!=="plan";
 if(which==="plan"){az=0;altitude=1.554;distance=L*1.48*s;target=[W*.5*s,0,H*.5*s];}
 else if(which==="temple"){az=-.12;altitude=.26;distance=L*.72*s;target=[W*.5*s,.88*s,H*.25*s];}
 else{az=.53;altitude=.62;distance=L*1.66*s;target=[W*.5*s,.24*s,H*.5*s];}
 document.querySelectorAll("[data-shot]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.shot===shot)));
 render();
}
function draw(){
 pending=false;if(!renderer||!map)return;
 const w=view.clientWidth,h=view.clientHeight;if(!w||!h)return;
 if(renderedWidth!==w || renderedHeight!==h){
  renderedWidth=w;renderedHeight=h;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);
 }
 const adjust=Math.max(1,(shot==="plan"?1:.8)/camera.aspect);
 const d=distance*adjust,c=Math.cos(altitude);
 camera.position.set(target[0]+d*Math.sin(az)*c,target[1]+d*Math.sin(altitude),target[2]+d*Math.cos(az)*c);
 camera.lookAt(...target);camera.updateMatrixWorld();
 sky.position.copy(camera.position);
 renderer.render(scene,camera);
 view.dataset.state="ready";
}
function render(){if(!pending&&renderer){pending=true;requestAnimationFrame(draw);}}
function setEdit(v){
 edit=v;document.querySelectorAll("[data-edit]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.edit===v)));
 editStat.textContent=v===null?"Chọn công cụ, rồi nhấp vào ô trên bản đồ.":"Nhấp vào ô để đặt "+({"#":"tường",".":"nền",S:"điểm bắt đầu",G:"đích"}[v])+".";
}
const ray=new T.Raycaster(), plane=new T.Plane(new T.Vector3(0,1,0),0), hit=new T.Vector3();
function paint(e){
 if(edit===null||!map)return;
 const rect=renderer.domElement.getBoundingClientRect();
 ray.setFromCamera(new T.Vector2((e.clientX-rect.x)/rect.width*2-1,1-(e.clientY-rect.y)/rect.height*2),camera);
 if(!ray.ray.intersectPlane(plane,hit))return;
 const c=Math.floor(hit.x/map.cell_size),r=Math.floor(hit.z/map.cell_size), row=map.grid[r];
 if(!row||row[c]===undefined)return;
 const prev=row[c];
 if(prev===edit)return;
 if(prev==="S"||prev==="G"){editStat.textContent="Ô đã có điểm "+(prev==="S"?"bắt đầu":"đích")+". Di chuyển điểm đó trước.";return;}
 if(edit==="S"||edit==="G"){
  const old=points()[edit];map.grid[old[0]][old[1]]=".";
 }
 row[c]=edit;drawCells();
 editStat.textContent="Đã đổi ô "+(c+1)+", "+(r+1)+". "+(path.length?"Lộ trình còn mở.":"Lộ trình bị chặn.");
}
if(renderer){
 const canvas=renderer.domElement;
 canvas.addEventListener("pointerdown",e=>{if(e.button!==0 && e.pointerType==="mouse")return;canvas.setPointerCapture(e.pointerId);gesture={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,moved:false};});
 canvas.addEventListener("pointermove",e=>{const p=gesture;if(!p||p.id!==e.pointerId)return;if(Math.hypot(e.clientX-p.startX,e.clientY-p.startY)>5)p.moved=true;if(p.moved){az-=(e.clientX-p.x)*.009;altitude=clamp(altitude+(e.clientY-p.y)*.007,.13,1.554);render();}p.x=e.clientX;p.y=e.clientY;});
 canvas.addEventListener("pointerup",e=>{if(gesture?.id===e.pointerId){if(!gesture.moved)paint(e);gesture=null;}});
 canvas.addEventListener("pointercancel",()=>{gesture=null;});
 canvas.addEventListener("wheel",e=>{if(!map)return;e.preventDefault();const l=Math.max(dims().width,dims().height)*map.cell_size;distance=clamp(distance*Math.exp(clamp(e.deltaY,-400,400)*.0014),l*.34,l*4);render();},{passive:false});
 canvas.addEventListener("keydown",e=>{if(!map)return;if(e.key==="ArrowLeft")az-=.12;else if(e.key==="ArrowRight")az+=.12;else if(e.key==="ArrowUp")altitude=clamp(altitude+.11,.13,1.554);else if(e.key==="ArrowDown")altitude=clamp(altitude-.11,.13,1.554);else return;e.preventDefault();render();});
}
for(const b of document.querySelectorAll("[data-shot]"))b.addEventListener("click",()=>preset(b.dataset.shot));
for(const b of document.querySelectorAll("[data-edit]"))b.addEventListener("click",()=>setEdit(edit===b.dataset.edit?null:b.dataset.edit));
$("#route").addEventListener("click",e=>{showRoute=!showRoute;e.currentTarget.setAttribute("aria-pressed",String(showRoute));if(routeLayer)routeLayer.visible=showRoute;render();});
$("#recipe").addEventListener("change",async e=>{
 const file=e.currentTarget.files?.[0];if(!file)return;
 try{if(file.size>32768)throw Error("Tệp JSON vượt 32 KiB.");apply(JSON.parse((await file.text()).replace(/^\uFEFF/,"")));}catch(err){editStat.textContent="Không mở được: "+err.message;}
 e.target.value="";
});
$("#save-recipe").addEventListener("click",()=>{
 if(!map)return;
 const payload={schema:map.schema,name:map.name,cell_size:map.cell_size,grid:map.grid.map(r=>r.join(""))};
 const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)+"\n"],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download="ast-map3d.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),8000);
 editStat.textContent="Đã tạo recipe JSON theo thiết lập hiện tại.";
});
if(renderer){
 new ResizeObserver(render).observe(view);
 const url=new URL("../../examples/map3d/demo.json",import.meta.url);
 try{const r=await fetch(url);if(!r.ok)throw Error("thiếu demo.json");apply(await r.json());}
 catch(err){stat.textContent="Không mở được bản mẫu: "+err.message+". Có thể mở recipe JSON từ máy.";view.dataset.state="error";}
}
