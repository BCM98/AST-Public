/* AST world map semantic editor, 64×64 proxy cells at 8 m. No physics. */
export const WORLD_GRID_SIZE=64;
export const WORLD_CELL_SIZE=8;
export const WORLD_ORIGIN_X=-240;
export const WORLD_ORIGIN_Z=-240;
const MAP_SCHEMA='ast.map3d/1',N=WORLD_GRID_SIZE,TOTAL=N*N,MAX_BYTES=32768;
const TILES={'.':'Nền','#':'Vật cản lưới',S:'Xuất phát',G:'Đích'};
const V=[[-1,0],[0,-1],[1,0],[0,1]];
const clone=v=>({schema:v.schema,name:v.name,cell_size:v.cell_size,grid:v.grid.slice()});
const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const allowedIndex=(x,z)=>integer(x,0,N-1)&&integer(z,0,N-1);
const STEP_COLORS=['#415f49','#29363e','#dbefac','#f8c287'];

export function validateWorldRecipe(obj){
 if(!obj||Object.getPrototypeOf(obj)!==Object.prototype||
    Object.keys(obj).sort().join('|')!=='cell_size|grid|name|schema'||obj.schema!==MAP_SCHEMA||
    obj.cell_size!==WORLD_CELL_SIZE||typeof obj.name!=='string'||
    !obj.name.length||obj.name.trim()!==obj.name||[...obj.name].length>80||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(obj.name)||
    !Array.isArray(obj.grid)||obj.grid.length!==N||!obj.grid.every(r=>typeof r==='string'&&r.length===N&&/^[.#SG]+$/.test(r)))
   throw Error('Cần công thức ast.map3d/1 đúng lưới 64 × 64, ô 8 m.');
 const chars=obj.grid.join('');
 if(chars.indexOf('S')<0||chars.indexOf('S')!==chars.lastIndexOf('S')||chars.indexOf('G')<0||chars.indexOf('G')!==chars.lastIndexOf('G'))
    throw Error('Lưới phải có đúng một điểm xuất phát và một đích.');
 return clone(obj);
}
export function worldCellCenter(col,row){
 if(!allowedIndex(col,row))throw Error('Ô nằm ngoài lưới 64 × 64.');
 return {x:WORLD_ORIGIN_X+(col+.5)*WORLD_CELL_SIZE,z:WORLD_ORIGIN_Z+(row+.5)*WORLD_CELL_SIZE};
}
function routeFor(grid){
 const tiles=grid.join(''),a=tiles.indexOf('S'),b=tiles.indexOf('G');
 const q=new Int32Array(TOTAL),previous=new Int32Array(TOTAL).fill(-1);
 let at=0,len=1;q[0]=a;previous[a]=a;
 while(at<len&&previous[b]<0){
  const i=q[at++],x=i%N,z=Math.floor(i/N);
  for(const [dx,dz] of V){const nx=x+dx,nz=z+dz,j=nz*N+nx;
   if(!allowedIndex(nx,nz)||previous[j]>=0||tiles[j]==='#')continue;
   previous[j]=i;q[len++]=j;
  }
 }
 const start=worldCellCenter(a%N,a/N|0),goal=worldCellCenter(b%N,b/N|0);
 if(previous[b]<0)return {state:'blocked',steps:null,path:[],start,goal};
 const path=[];for(let i=b;;i=previous[i]){path.push([i%N,i/N|0]);if(i===a)break;}
 path.reverse();return {state:'clear',steps:path.length-1,path,start,goal};
}
export function routeForWorldRecipe(recipe){return routeFor(validateWorldRecipe(recipe).grid);}
export function updateWorldTile(recipe,col,row,brush){
 const map=validateWorldRecipe(recipe);
 if(!allowedIndex(col,row)||!Object.hasOwn(TILES,brush))throw Error('Ô hoặc cọ chỉnh sửa không hợp lệ.');
 const old=map.grid[row][col];if(old===brush)return map;
 if(old==='S'||old==='G')throw Error('Dời điểm đang ở ô này đến ô trống khác trước.');
 if(brush==='S'||brush==='G')map.grid=map.grid.map(r=>r.replace(brush,'.'));
 const r=map.grid[row];map.grid[row]=r.slice(0,col)+brush+r.slice(col+1);
 return map;
}
function add(doc, root, tag, cls, txt){const n=doc.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;root.append(n);return n;}
function fmt(x){return String(x).replace('-', '−');}
function indices(recipe){const s=recipe.grid.join('').indexOf('S');return {col:s%N,row:s/N|0};}
function encode(recipe){return JSON.stringify(clone(recipe),null,2)+'\n';}
function save(doc,text){
 const u=URL.createObjectURL(new Blob([text],{type:'application/json;charset=utf-8'})),a=doc.createElement('a');
 a.href=u;a.download='ast-world512.map3d.json';doc.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);
}
export function mountWorldGrid(target,{recipe,onChange,onFocus,onSendUnity,onExport3D}={}){
 if(!target?.ownerDocument)throw Error('Cần vùng giao diện World 512.');
 const doc=target.ownerDocument; let map=validateWorldRecipe(recipe),route=routeFor(map.grid),selected=indices(map),brush='.',dirty=true;
 target.classList.add('hud','world-grid-512');
 target.dataset.worldGrid='512';
 target.hidden=true;
 const title=add(doc,target,'h2','wg-title','Bản đồ tuyến · 512 m');
 title.id='wg512-heading';target.setAttribute('aria-labelledby',title.id);
 const close=add(doc,target,'button','wg-close','Đóng');close.type='button';close.dataset.wgClose='true';
 add(doc,target,'p','wg-note','64 × 64 ô · 8 m/ô. Mỗi ô là dữ liệu quy hoạch tuyến, không phải hình học, va chạm hay bảo đảm nhân vật đi được.');
 const legend=add(doc,target,'div','wg-brushes');
 legend.setAttribute('aria-label','Cọ chỉnh ô');
 const buttons={};for(const [key,label] of Object.entries(TILES)){
  const b=add(doc,legend,'button',null,label);b.type='button';b.dataset.wgBrush=key;
  b.addEventListener('click',()=>chooseBrush(key));buttons[key]=b;
 }
 const fig=add(doc,target,'div','wg-figure');
 const canvas=add(doc,fig,'canvas','wg-canvas');canvas.id='wg512-canvas';canvas.width=512;canvas.height=512;
 canvas.tabIndex=0;canvas.setAttribute('aria-label','Lưới tuyến 64 × 64. Phím mũi tên chọn ô; Enter hoặc cách áp dụng cọ.');
 canvas.setAttribute('aria-describedby','wg512-cell');
 const ctx=canvas.getContext('2d',{alpha:false});
 const choose=add(doc,target,'div','wg-pick');
 const spans=[];
 for(const [key,label] of [['col','Cột'],['row','Hàng']]){
  const lab=add(doc,choose,'label',null,label+' ');
  const input=add(doc,lab,'input');input.type='number';input.min='0';input.max='63';input.step='1';input.dataset.wgIndex=key;
  input.addEventListener('change',()=>{const val=input.value?Number(input.value):NaN;if(integer(val,0,N-1))select(key==='col'?val:selected.col,key==='row'?val:selected.row);else{input.value=String(selected[key]);say('Chọn số ô từ 0 tới 63.',true);}});spans.push([key,input]);
 }
 const focus=add(doc,choose,'button',null,'Tới ô trong 3D');focus.type='button';focus.id='wg512-focus';focus.disabled=typeof onFocus!=='function';
 focus.addEventListener('click',()=>{onFocus?.(worldCellCenter(selected.col,selected.row));});
 const cellInfo=add(doc,target,'p','wg-note');cellInfo.id='wg512-cell';
 const routeInfo=add(doc,target,'output','wg-route');routeInfo.id='wg512-route';
 const actions=add(doc,target,'div','wg-actions');
 const download=add(doc,actions,'button',null,'Lưu JSON');download.type='button';download.id='wg512-export';
 const inputLabel=add(doc,actions,'label','wg-file','Mở JSON');
 const input=add(doc,inputLabel,'input');input.type='file';input.id='wg512-import';input.accept='.json,application/json';input.setAttribute('aria-label','Mở tệp bản đồ lưới 512 m');
 if(typeof onSendUnity==='function'){
  const send=add(doc,actions,'button',null,'Gửi quy hoạch 512 m sang Unity');
  send.type='button';send.id='unity-send512';
  send.addEventListener('click',()=>{try{onSendUnity(clone(map));}catch(e){say(e.message,true);}});
 }
 if(typeof onExport3D==='function'){
  const export3d=add(doc,actions,'button',null,'Xuất cảnh 3D cho Unity');export3d.id='unity-export3d512';export3d.type='button';
  export3d.addEventListener('click',async()=>{
   if(export3d.disabled)return;export3d.disabled=true;
   try{say('Đang chuẩn bị mesh, collider riêng và dữ liệu…');const id=await onExport3D(clone(map));say('Đã xuất '+id+'.zip · cần Unity Editor để nhập và chạy thử.');}
   catch(e){say(e.message,true);}finally{export3d.disabled=false;}
  });
 }
 const status=add(doc,target,'p','wg-status');status.id='wg512-status';status.setAttribute('role','status');
 function say(t,error=false){status.textContent=t;status.dataset.error=String(error);}
 function chooseBrush(key){brush=key;for(const [k,b] of Object.entries(buttons))b.setAttribute('aria-pressed',String(k===key));}
 function chooseDescription(){
  const loc=worldCellCenter(selected.col,selected.row),tile=map.grid[selected.row][selected.col];
  cellInfo.textContent='Ô '+selected.col+', '+selected.row+' · X '+fmt(loc.x)+' m, Z '+fmt(loc.z)+' m · '+TILES[tile];
  for(const [key,input] of spans)input.value=String(selected[key]);
 }
 function draw(){
  if(!ctx||target.hidden){dirty=true;return;}
  dirty=false;
  const scale=canvas.width/N,half=scale/2;
  ctx.fillStyle='#182824';ctx.fillRect(0,0,canvas.width,canvas.height);
  for(let row=0;row<N;row++)for(let col=0;col<N;col++){
   const tile=map.grid[row][col];
   ctx.fillStyle=STEP_COLORS[tile==='#'?1:tile==='S'?2:tile==='G'?3:0];
   ctx.fillRect(col*scale,row*scale,scale,scale);
  }
  ctx.lineWidth=1;ctx.strokeStyle='#d8e5ca36';ctx.beginPath();
  for(let i=0;i<=N;i+=8){const p=i*scale;ctx.moveTo(p,0);ctx.lineTo(p,canvas.height);ctx.moveTo(0,p);ctx.lineTo(canvas.width,p);}
  ctx.stroke();
  if(route.path.length>1){ctx.lineWidth=2.6;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#ffdf86';ctx.beginPath();
   for(const [i,[x,z]] of route.path.entries()){if(i===0)ctx.moveTo(x*scale+half,z*scale+half);else ctx.lineTo(x*scale+half,z*scale+half);}ctx.stroke();
   for(const [x,z] of [route.path[0],route.path[route.path.length-1]]){ctx.fillStyle=STEP_COLORS[map.grid[z][x]==='S'?2:3];ctx.fillRect(x*scale+1,z*scale+1,scale-2,scale-2);}
  }
  ctx.lineWidth=2.3;ctx.strokeStyle='#101918';ctx.strokeRect(selected.col*scale-1,selected.row*scale-1,scale+2,scale+2);
  ctx.lineWidth=1.4;ctx.strokeStyle='#fff9ed';ctx.strokeRect(selected.col*scale+.6,selected.row*scale+.6,scale-1.2,scale-1.2);
 }
 function refresh(){chooseDescription();routeInfo.value=route.steps===null?'Bị chặn trên lưới':route.steps+' bước lưới · '+route.steps*WORLD_CELL_SIZE+' m quy đổi';routeInfo.dataset.state=route.state;draw();}
 function select(col,row){if(!allowedIndex(col,row))return;selected={col,row};chooseDescription();draw();}
 function safeRoute(){return {state:route.state,steps:route.steps,path:route.path.map(x=>x.slice()),start:{...route.start},goal:{...route.goal}};}
 function mutate(col,row){
  select(col,row);
  if(map.grid[row][col]===brush){say('Ô đã đúng loại đã chọn.');return;}
  try{const candidate=updateWorldTile(map,col,row,brush);map=candidate;route=routeFor(map.grid);
   refresh();onChange?.(clone(map),safeRoute());say('Đã cập nhật ô '+col+', '+row+'.');
  }catch(e){say(e.message,true);}
 }
 function importRecipe(obj){
  const value=validateWorldRecipe(obj);
  map=value;route=routeFor(map.grid);selected=indices(map);
  refresh();onChange?.(clone(map),safeRoute());say('Đã mở lưới 512 m.');
  return clone(map);
 }
 function setOpen(open){target.hidden=!open;if(open&&dirty)draw();if(!open)say('');return !!open;}
 canvas.addEventListener('click',ev=>{
  const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
  const col=Math.floor(N*(ev.clientX-rect.left)/rect.width),row=Math.floor(N*(ev.clientY-rect.top)/rect.height);
  if(allowedIndex(col,row))mutate(col,row);
 });
 canvas.addEventListener('keydown',ev=>{
  const movement={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(Object.hasOwn(movement,ev.key)){const [x,z]=movement[ev.key];ev.preventDefault();select(selected.col+x,selected.row+z);}
  else if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();mutate(selected.col,selected.row);}
 });
 download.addEventListener('click',()=>{save(doc,encode(map));say('Đã lưu lưới JSON.');});
 input.addEventListener('change',async ev=>{
  const f=ev.currentTarget.files?.[0];if(!f)return;
  try{if(!/\.json$/i.test(f.name)||f.size>MAX_BYTES)throw Error('Chọn tệp .json không quá 32 KiB.');
   let obj;try{obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()));}
   catch{throw Error('Không đọc được JSON UTF‑8.');}importRecipe(obj);
  }catch(error){say(error.message,true);}finally{input.value='';}
 });
 close.addEventListener('click',()=>{setOpen(false);target.dispatchEvent(new CustomEvent('worldgridclose',{bubbles:true}));});
 target.addEventListener('keydown',ev=>{if(ev.key==='Escape'){ev.stopPropagation();close.click();}});
 chooseBrush(brush);refresh();
 return {element:target,importRecipe,getRecipe:()=>clone(map),setOpen,routeInfo:safeRoute};
}
