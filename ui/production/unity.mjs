// AST→Unity packet producer. Pure by default; writes only through a user-chosen ASTInbox.
const text = new TextEncoder(), hex = b => Array.from(b, i => i.toString(16).padStart(2,'0')).join('');
export const MAX_WAV = 8 * 1024 * 1024;
export const MANIFEST_SCHEMA = 'ast.unity.scene/1';
export const PLAN_SCHEMA = 'ast.unity.plan/1';
const SLUG = /^[a-z][a-z0-9_-]{0,47}$/;
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
function assert(ok, why){if(!ok)throw new Error(why);}
const utf8 = s=>text.encode(s);
const json = o=>utf8(JSON.stringify(o,null,2)+'\n');
async function sha(bytes){return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)));}
export function validateWav(bytes){
 assert(bytes instanceof Uint8Array && bytes.length>=46 && bytes.length <= MAX_WAV,'WAV phải nhỏ hơn hoặc bằng 8 MiB.');
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const tag=(o,s)=>[...s].every((x,i)=>bytes[o+i]===x.charCodeAt(0));
 assert(tag(0,'RIFF')&&tag(8,'WAVE')&&d.getUint32(4,true)+8===bytes.length,'WAV cần đúng RIFF/WAVE.');
 let fmt=0,data=0,align=0;
 for(let at=12;at<bytes.length;){
  assert(at+8<=bytes.length,'WAV thiếu tiêu đề khối.');
  const n=d.getUint32(at+4,true),start=at+8,next=start+n+(n%2);
  assert(next<=bytes.length,'WAV thiếu dữ liệu khối.');
  if(tag(at,'fmt ')){
   assert(!fmt&&n>=16&&n<=40&&d.getUint16(start,true)===1,'Chỉ WAV PCM.');
   const ch=d.getUint16(start+2,true), hz=d.getUint32(start+4,true),bits=d.getUint16(start+14,true);
   align=ch*bits/8;
   assert((ch===1||ch===2)&&hz>=8000&&hz<=48000&&(bits===16||bits===24)&&d.getUint16(start+12,true)===align&&d.getUint32(start+8,true)===hz*align,'WAV PCM cần mono/stereo, 8–48 kHz, 16/24-bit.');
   fmt=1;
  }else if(tag(at,'data')){assert(!data&&fmt&&n>=align&&n%align===0,'WAV không có khung PCM hợp lệ.');data=n;}
  at=next;
 }
 assert(fmt&&data,'WAV thiếu âm thanh PCM.');return true;
}
function validateRecipe(r, mode) {
 assert(r&&Object.keys(r).sort().join('|')==='cell_size|grid|name|schema'&&r.schema==='ast.map3d/1'&&typeof r.name==='string'&&[...r.name].length>=1&&[...r.name].length<=80&&r.name===r.name.trim()&&!/[\x00-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(r.name),'Cần công thức AST hợp lệ và tên map in được.');
 assert(Number.isFinite(r.cell_size)&&r.cell_size>=.01&&r.cell_size<=100,'Ô cần từ 0,01 tới 100 m.');
 assert(Array.isArray(r.grid)&&r.grid.length>=1&&r.grid.length<=64&&r.grid.every(s=>typeof s==='string'&&/^[#.SG]{1,64}$/.test(s)&&s.length===r.grid[0].length),'Cần lưới chữ nhật 1–64 ô mỗi cạnh.');
 const line=r.grid.join('');assert(line.split('S').length===2&&line.split('G').length===2,'Map cần đúng một S và một G.');
 assert(mode==='plan512' ? (r.grid.length===64&&r.grid[0].length===64&&r.cell_size===8) : mode==='flat'||(mode==='lotus'&&r.grid.length===32&&r.grid[0].length===36&&r.cell_size===1),'Chọn đúng chế độ: hồ 36×32 ô 1 m, quy hoạch 64×64 ô 8 m hoặc map phẳng.');
 return r;
}
export async function buildUnityPackage(recipe,{id='ho-sen-dao-nguyen',mode='flat',wav=null}={}){
 assert(SLUG.test(id)&&!reserved.test(id),'Mã gói cần 1–48 ký tự chữ thường, số, - hoặc _.');
 const {grid,cell_size:s,name}=validateRecipe(recipe,mode);
 const w=grid[0].length,h=grid.length,L=grid.join(''),a=L.indexOf('S'),b=L.indexOf('G');
 const plan=mode==='plan512';
 // Load the same coordinates, validation and route tie-break used by the map editor.
 const world=plan ? await import('../map3d/quality-grid512.mjs') : null;
 const origin=plan ? [world.WORLD_ORIGIN_X,0,world.WORLD_ORIGIN_Z] : [0,0,0];
 const high=z=>mode==='lotus'&&z>=8&&z<26 ? .12*Math.min(z-7,26-z,3) : 0;
 const pt=n=>[origin[0]+(n%w+.5)*s,high(Math.floor(n/w)),origin[2]+(Math.floor(n/w)+.5)*s];
 let route=[];
 if(plan){
  route=world.routeForWorldRecipe(recipe).path.map(([x,z])=>({position:pt(z*w+x)}));
 } else {
 const prev=new Int32Array(w*h).fill(-1), queue=[a];prev[a]=a;
 for(let i=0;i<queue.length&&prev[b]<0;i++){
  const n=queue[i],x=n%w,z=Math.floor(n/w);
  for(const [dx,dz] of [[0,-1],[1,0],[0,1],[-1,0]]){const xx=x+dx,zz=z+dz,q=zz*w+xx;if(xx<0||xx>=w||zz<0||zz>=h||prev[q]>=0||grid[zz][xx]==='#')continue;prev[q]=n;queue.push(q);}
 }
 if(prev[b]>=0){for(let n=b;;n=prev[n]){route.push({position:pt(n)});if(n===a)break;}route.reverse();}
 }
 const kind=(x,z)=>{if(plan)return grid[z][x]==='#'?null:'plan';const voidBand=mode==='lotus'&&z>=8&&z<26;if(grid[z][x]!=='#')return voidBand?'bridge':'ground';return voidBand&&(x<17||x>19)?null:'wall';};
 const surfaces=[];
 for(let z=0;z<h;z++)for(let x=0;x<w;){
  const k=kind(x,z);if(!k){x++;continue;}
  let end=x+1;while(end<w&&kind(end,z)===k)end++;
  const height=plan ? .05 : k==='wall'?Math.max(.02,s):Math.max(.025,s*.24);
  surfaces.push({id:k+'-'+z+'-'+x,kind:k,center:[origin[0]+(x+end)*s/2,high(z)+(k==='wall'?height/2:-height/2),origin[2]+(z+.5)*s],size:[(end-x)*s,height,s]});
  x=end;
 }
 let audio=[];if(wav!==null){validateWav(wav);wav=new Uint8Array(wav);audio=[{file:'ambient.wav',sha256:await sha(wav),loop:true,volume:.55}];}
 const manifest={schema:plan?PLAN_SCHEMA:MANIFEST_SCHEMA,id,title:name,units:'m',axes:'x-right,y-up,z-forward',surfaces,spawn:pt(a),goal:pt(b),route,audio};
 if(plan)manifest.plan={origin,cellSize:s,rows:grid.slice()};
 const files=[{name:'manifest.json',bytes:json(manifest)}];if(wav)files.push({name:'ambient.wav',bytes:wav});
 return {manifest,files,sha256:await sha(files[0].bytes)};
}
// ZIP STORE output: known filenames, safe fixed time, no compression dependency.
const crcTable=new Uint32Array(256);
for(let i=0;i<256;i++){let a=i;for(let j=0;j<8;j++)a=(a>>>1)^((a&1)?0xedb88320:0);crcTable[i]=a;}
function crc32(b){let a=0xffffffff;for(const v of b)a=(a>>>8)^crcTable[(a^v)&255];return (a^0xffffffff)>>>0;}
export function packetZip(files){
 const parts=[],cd=[];let pos=0,cdSize=0;
 for(const f of files){
  assert(['manifest.json','ambient.wav','scene.json'].includes(f.name)&&f.bytes instanceof Uint8Array,'Tệp gói không hợp lệ.');
  const n=utf8(f.name), b=f.bytes, l=new Uint8Array(30+n.length),d=new DataView(l.buffer), c=new Uint8Array(46+n.length),e=new DataView(c.buffer),crc=crc32(b);
  d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(12,0x21,true);d.setUint32(14,crc,true);d.setUint32(18,b.length,true);d.setUint32(22,b.length,true);d.setUint16(26,n.length,true);l.set(n,30);
  e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);e.setUint16(6,20,true);e.setUint16(14,0x21,true);e.setUint32(16,crc,true);e.setUint32(20,b.length,true);e.setUint32(24,b.length,true);e.setUint16(28,n.length,true);e.setUint32(42,pos,true);c.set(n,46);
  parts.push(l,b); cd.push(c); pos+=l.length+b.length; cdSize+=c.length;
 }
 const end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,cdSize,true);e.setUint32(16,pos,true);
 return new Blob([...parts,...cd,end],{type:'application/zip'});
}
async function main(){
 const el=id=>document.getElementById(id), message=t=>{el('status').textContent=t;};
 el('pick').hidden=typeof window.showDirectoryPicker!=='function';
 let pack=null,busy=false,generation=0, bridgeRecipe=null, bridgeWav=null, handoffError=null;
 const consume=k=>{try{const s=sessionStorage.getItem(k);sessionStorage.removeItem(k);return s;}catch(_){return null;}};
 const hMap=consume('ast.unity.map/1'), hWav=consume('ast.unity.wav/1'), hMode=consume('ast.unity.mode/1');
 try{
  if(hMap&&hMap.length<=32768){const chosen=hMode??'flat';bridgeRecipe=validateRecipe(JSON.parse(hMap),chosen);let slug=bridgeRecipe.name
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/đ/g,'d').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);
   if(SLUG.test(slug)&&!reserved.test(slug))el('id').value=slug;
   el('mode').value=chosen;
  }
 }catch(e){bridgeRecipe=null;handoffError=e.message;message(handoffError);}
 try{if(hWav&&hWav.length<=Math.ceil(2*1024*1024/3)*4){const raw=Uint8Array.from(atob(hWav),v=>v.charCodeAt(0));validateWav(raw);bridgeWav=raw;}}
 catch(_){bridgeWav=null;}
 if(bridgeRecipe||bridgeWav)message('Đã nhận '+(bridgeRecipe?'map hiện tại':'')+(bridgeRecipe&&bridgeWav?' và ':'')+(bridgeWav?'WAV hiện tại':'')+' từ AST. Chưa ghi tệp.');
 const invalidate=()=>{generation++;pack=null;el('summary').hidden=true;el('zip').disabled=el('pick').disabled=true;message('Thay đổi đầu vào. Hãy xem trước gói mới.');};
 for(const id of ['recipe','wav','id','mode'])el(id).addEventListener('change',invalidate);
 el('id').addEventListener('input',invalidate);
 el('preview').onclick=async()=>{
  if(busy)return;busy=true;invalidate();const revision=generation;message('Đang chuẩn bị…');
  try{
   const input=el('recipe').files[0], audio=el('wav').files[0];
   assert(input||!handoffError,'Map chuyển từ trình sửa không hợp lệ. Chọn tệp JSON của anh.');
   assert(!input||input.size<=32768,'Công thức map tối đa 32 KiB.');assert(!audio||audio.size<=MAX_WAV,'WAV tối đa 8 MiB.');
   const recipe=input?JSON.parse((await input.text()).replace(/^\uFEFF/,'')):bridgeRecipe??await (async()=>{const v=await fetch(el('mode').value==='plan512'?'../../examples/map3d/lotus512.json':'../../examples/map3d/lotus.json');assert(v.ok,'Không có map mẫu trong bản này; hãy chọn JSON.');return v.json();})();
   const staged=await buildUnityPackage(recipe,{id:el('id').value.trim(),mode:el('mode').value,wav:audio?new Uint8Array(await audio.arrayBuffer()):bridgeWav});
   assert(revision===generation,'Đầu vào đã thay đổi. Hãy xem trước gói mới.');pack=staged;
   const m=pack.manifest;
   el('summary').textContent=m.title+' · '+m.surfaces.length+(m.schema===PLAN_SCHEMA?' dải quy hoạch ở Y=0, không va chạm':' khối va chạm')+' · '+(m.route.length?(m.route.length-1)+' bước':'tuyến bị chặn')+' · '+m.audio.length+' WAV\nUnity sẽ chỉ tạo mới Assets/ASTBridge/'+m.id+'/. SHA-256 '+pack.sha256;
   el('summary').hidden=false;el('zip').disabled=el('pick').disabled=false;message('Gói đã sẵn sàng, chưa ghi vào máy.');
  }catch(e){message(e.message)}finally{busy=false;}
 };
 el('zip').onclick=()=>{if(!pack||busy)return;const o=URL.createObjectURL(packetZip(pack.files)),a=document.createElement('a');a.href=o;a.download=pack.manifest.id+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(o),3000);};
 el('pick').onclick=async()=>{
  if(!pack||busy)return;busy=true;const p=pack;let child='';
  try{
   const root=await window.showDirectoryPicker({id:'ast-unity-inbox',mode:'readwrite'});
   assert(root.name==='ASTInbox','Hãy chọn thư mục ASTInbox do anh tạo cạnh Assets của dự án Unity.');
   if(!window.confirm('Tạo 1 gói dữ liệu riêng trong ASTInbox đã chọn? Không ghi vào Assets.'))return;
   child=p.manifest.id+'-'+crypto.randomUUID().slice(0,12);
   try{await root.getDirectoryHandle(child);throw Error('Đã có thư mục tên này; thử lại để tránh ghi đè.');}catch(e){if(e?.name!=='NotFoundError')throw e;}
   const out=await root.getDirectoryHandle(child,{create:true});
   // Manifest's presence signals completeness, so write WAV first.
   for(const f of [...p.files].reverse()){
    try{await out.getFileHandle(f.name);throw Error('Tệp đã tồn tại; không ghi đè.');}catch(e){if(e?.name!=='NotFoundError')throw e;}
    const file=await out.getFileHandle(f.name,{create:true}), stream=await file.createWritable();
    await stream.write(f.bytes);await stream.close();
   }
   message('Đã gửi '+child+' vào ASTInbox. Trong Unity mở Tools → AST → Import Map Packet.');
  }catch(e){message((e?.name==='AbortError'?'Đã hủy.':e.message)+(child?' Kiểm tra thư mục '+child+' nếu thao tác dở dang.':''));}
  finally{busy=false;}
 };
}
if(typeof document!=='undefined'&&document.getElementById('preview'))main();
