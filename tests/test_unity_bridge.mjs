import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {buildUnityPackage,packetZip,validateWav} from '../ui/production/unity.mjs';
const lotus=JSON.parse(await readFile(process.argv[2] || new URL('../examples/map3d/lotus.json',import.meta.url),'utf8'));
const a=await buildUnityPackage(lotus,{mode:'lotus'});
const m=a.manifest;
assert.equal(m.route.length,25);assert(m.route.slice(1).every((p,i)=>Math.abs(p.position[1]-m.route[i].position[1])<=.121));assert.equal(m.schema,'ast.unity.scene/1');
const covers=(x,z,b)=>Math.abs(b.center[0]-x)<b.size[0]/2&&Math.abs(b.center[2]-z)<b.size[2]/2;
assert(!m.surfaces.some(b=>covers(3.5,14.5,b)),'nothing invisible fills the pond');
assert(m.surfaces.some(b=>b.kind==='bridge'&&covers(18.5,14.5,b)));
assert(m.surfaces.some(b=>b.kind==='ground'&&covers(18.5,2.5,b)));
const changed=structuredClone(lotus);changed.grid[16]=changed.grid[16].replace('...','###');
const blocked=(await buildUnityPackage(changed,{mode:'lotus'})).manifest;
assert.equal(blocked.route.length,0);assert(blocked.surfaces.some(b=>b.kind==='wall'&&covers(18.5,16.5,b)));
const flat={schema:'ast.map3d/1',name:'Map Test',cell_size:.5,grid:['S.G','###']};
assert.equal((await buildUnityPackage(flat)).manifest.route.length,3);
await assert.rejects(()=>buildUnityPackage(flat,{mode:'lotus'}));
await assert.rejects(()=>buildUnityPackage(flat,{id:'../no'}));
await assert.rejects(()=>buildUnityPackage(flat,{id:'aux'}));
await assert.rejects(()=>buildUnityPackage({...flat,grid:['SSG']}));
const wav=new Uint8Array(48), dv=new DataView(wav.buffer);
for(const [offset,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])wav.set(new TextEncoder().encode(s),offset);
dv.setUint32(4,40,true);dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,1,true);dv.setUint32(24,8000,true);dv.setUint32(28,16000,true);dv.setUint16(32,2,true);dv.setUint16(34,16,true);dv.setUint32(40,4,true);
assert(validateWav(wav));assert.throws(()=>validateWav(wav.subarray(0,47)));
const bad=new Uint8Array(wav);bad[20]=3;assert.throws(()=>validateWav(bad));
const withWav=await buildUnityPackage(lotus,{mode:'lotus',wav});
assert.equal(withWav.files.length,2);assert.match(withWav.manifest.audio[0].sha256,/^[a-f0-9]{64}$/);
assert.equal((await buildUnityPackage(lotus,{mode:'lotus'})).sha256,a.sha256);
const zip=Buffer.from(await packetZip(withWav.files).arrayBuffer());
assert.equal(zip.readUInt32LE(0),0x04034b50);assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
if(process.argv[3])await writeFile(process.argv[3],zip);
console.log('UNITY_BRIDGE_PRODUCER_PASS', {surfaces:m.surfaces.length, routePoints:m.route.length, wavBytes:wav.length, sha:a.sha256});

// Verify the 512 m semantic manifest as a consumer would read the exported bytes.
const {worldCellCenter,routeForWorldRecipe,updateWorldTile}=await import('../ui/map3d/quality-grid512.mjs');
const world=JSON.parse(await readFile(new URL('../examples/map3d/lotus512.json',import.meta.url),'utf8'));
async function checkPlan(r){
 const pack=await buildUnityPackage(r,{mode:'plan512',id:'world512'});
 const data=JSON.parse(new TextDecoder().decode(pack.files[0].bytes));
 assert.equal(data.schema,'ast.unity.plan/1');assert.deepEqual(data.plan,{origin:[-240,0,-240],cellSize:8,rows:r.grid});
 const canonical=routeForWorldRecipe(r);
 const xyz=([x,z])=>{const p=worldCellCenter(x,z);return [p.x,0,p.z];};
 assert.deepEqual(data.route.map(v=>v.position),canonical.path.map(xyz));
 assert.deepEqual(data.spawn,[canonical.start.x,0,canonical.start.z]);
 assert.deepEqual(data.goal,[canonical.goal.x,0,canonical.goal.z]);
 const hits=new Uint8Array(4096);
 for(const b of data.surfaces){
  assert.equal(b.kind,'plan');assert.equal(b.center[1]+b.size[1]/2,0);assert.equal(b.size[1],.05);assert.equal(b.size[2],8);
  const x=(b.center[0]-b.size[0]/2+240)/8, z=(b.center[2]+236)/8, n=b.size[0]/8;
  assert(Number.isInteger(n)&&n>0&&Number.isInteger(x)&&x>=0&&x+n<=64&&Number.isInteger(z)&&z>=0&&z<64);
  for(let j=0;j<n;j++)hits[64*z+x+j]++;
 }
 Array.from(r.grid.join('')).forEach((c,i)=>assert.equal(hits[i],+(c!=='#')));
 assert.deepEqual(JSON.parse(JSON.stringify(data.plan.rows)),r.grid);
 return pack;
}
const w1=await checkPlan(world);
assert.equal(w1.manifest.route.length,69);assert.equal((await checkPlan(world)).sha256,w1.sha256);
const empty=Array(64).fill('#'.repeat(64)),grid=empty.slice();
grid[0]='S.G'+'#'.repeat(61);grid[63]='#'.repeat(63)+'.';
const edge={...world,grid};
const edgePack=await checkPlan(edge);assert.deepEqual(edgePack.manifest.spawn,[-236,0,-236]);
assert(edgePack.manifest.surfaces.some(b=>b.center[0]===268&&b.center[2]===268));
assert.equal(edgePack.manifest.route.length,3);
const revised=updateWorldTile(edge,1,0,'#');const broken=await checkPlan(revised);
assert.equal(broken.manifest.route.length,0);assert.notEqual(edgePack.sha256,broken.sha256);assert.equal(grid[0][1],'.');
await assert.rejects(()=>buildUnityPackage(lotus,{mode:'plan512'}));
await assert.rejects(()=>buildUnityPackage({...world,cell_size:4},{mode:'plan512'}));
const pzip=Buffer.from(await packetZip(w1.files).arrayBuffer());
const nameLen=pzip.readUInt16LE(26),bodySize=pzip.readUInt32LE(18),at=30+nameLen;
assert.equal(pzip.subarray(30,at).toString(),'manifest.json');
assert.equal(pzip.subarray(at,at+bodySize).toString(),Buffer.from(w1.files[0].bytes).toString());
console.log('UNITY_512_PLAN_EXPORT_PASS',{spans:w1.manifest.surfaces.length,routeSteps:w1.manifest.route.length-1,worldCellCoverage:4096,sha256:w1.sha256});
// Exercise the actual bridge page event handlers with its session contract.
async function openBridge(stored,scenario){
 const ids='pick status zip recipe wav id mode preview summary'.split(' ');
 const nodes=Object.fromEntries(ids.map(id=>[id,{value:'',hidden:false,disabled:false,files:[],addEventListener(){}}]));
 nodes.mode.value='lotus';
 const session=new Map(Object.entries(stored));let fetchCount=0;
 const original={fetch:globalThis.fetch,window:globalThis.window,document:globalThis.document,sessionStorage:globalThis.sessionStorage};
 try{
  globalThis.fetch=()=>{fetchCount++;throw Error('Unexpected recipe fallback');};
  globalThis.window={};globalThis.document={getElementById:id=>nodes[id]};
  globalThis.sessionStorage={getItem:key=>session.get(key)??null,removeItem:key=>session.delete(key)};
  await import('../ui/production/unity.mjs?test='+scenario);
  assert.equal(session.size,0);await nodes.preview.onclick();assert.equal(fetchCount,0);
  return nodes;
 }finally{for(const [k,v] of Object.entries(original)){if(v===undefined)delete globalThis[k];else globalThis[k]=v;}}
}
const screen=await openBridge({'ast.unity.map/1':JSON.stringify(revised),'ast.unity.mode/1':'plan512'},'edited-plan');
assert.equal(screen.mode.value,'plan512');assert.equal(screen.zip.disabled,false);assert(screen.summary.textContent.includes('tuyến bị chặn'));assert(screen.summary.textContent.includes('không va chạm'));
const mismatched=await openBridge({'ast.unity.map/1':JSON.stringify(lotus),'ast.unity.mode/1':'plan512'},'wrong-recipe');
assert.equal(mismatched.zip.disabled,true);assert(mismatched.status.textContent.includes('không hợp lệ'));
console.log('UNITY_EDITED_WORLD_HANDOFF_PASS');

// The 512 editor, not the small-map panel, must own an accessible live export.
const {mountWorldGrid}=await import('../ui/map3d/quality-grid512.mjs');
class GridElement{
 constructor(tag,ownerDocument){
  this.tag=tag;this.ownerDocument=ownerDocument;this.classList={add(){}};this.dataset={};this.children=[];this.events={};
 }
 append(child){this.children.push(child);}
 setAttribute(){}
 getContext(){return null;}
 addEventListener(event,fn){this.events[event]=fn;}
 click(){this.events.click?.({});}
 find(id){return this.id===id ? this : this.children.map(child=>child.find(id)).find(Boolean);}
}
const gridDoc={createElement:tag=>new GridElement(tag,gridDoc)};
const gridTarget=gridDoc.createElement('aside');
const seen=[];let rejectSend=false;
const mounted=mountWorldGrid(gridTarget,{recipe:edge,onSendUnity:r=>{if(rejectSend)throw Error('Lưu bản đồ JSON.');seen.push(r);}});
assert(gridTarget.hidden);
mounted.setOpen(true);assert.equal(gridTarget.hidden,false);
const send=gridTarget.find('unity-send512');assert.equal(send.type,'button');assert.match(send.textContent,/512 m sang Unity/);
mounted.importRecipe(revised);send.click();assert.deepEqual(seen,[revised]);
seen[0].grid[0]=edge.grid[0];assert.deepEqual(mounted.getRecipe(),revised,'handoff receives a copy of the current editor state');
rejectSend=true;send.click();assert.equal(gridTarget.find('wg512-status').dataset.error,'true');
assert.equal(gridTarget.find('wg512-status').textContent,'Lưu bản đồ JSON.');
const standalone=gridDoc.createElement('aside');mountWorldGrid(standalone,{recipe:edge});
assert.equal(standalone.find('unity-send512'),undefined,'standalone grid without bridge callback offers no dead button');
console.log('UNITY_VISIBLE_WORLD_GRID_ACTION_PASS');
