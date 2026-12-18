'use strict';
const $=id=>document.getElementById(id);
const post=(path,data)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}).then(async r=>{const j=await r.json();if(!r.ok)throw Error('blocked');return j});
const get=path=>fetch(path).then(r=>r.json());
let lang='vi', maps={}, result=null, pending=false, offer=null, node={},
    catalog=null, batch=null, batchResult=null, batchBusy=false, loadingCatalog=false;
const selections=new Set();
const t=(key,p={})=>(maps[lang]?.[key]||maps.en?.[key]||key).replace(/\{(\w+)\}/g,(_,k)=>p[k]||'');
const wf=()=>$('workflow').value;
const states={REVIEW_REQUIRED:'job.review',DONE:'job.done',BLOCKED:'job.genericError',FAILED:'job.genericError'};
function paint(){
  document.documentElement.lang=lang;$('locale').value=lang;document.title=t('app.title');$('read-intro').href='intro-'+lang;
  document.querySelectorAll('[data-t]').forEach(e=>e.textContent=t(e.dataset.t));
  const profiles={'WF-IMAGE':['image','.png,.jpg,.jpeg'],'WF-GLB':['glb','.glb'],'WF-CHARACTER':['rig','.glb'],
      'WF-ANIMATION':['clip','.glb'],'WF-GAMEPLAY':['symbols','.cs']};
  const [mode,ext]=profiles[wf()];
  $('scope').textContent=t('workflow.'+mode+'Scope');
  $('input').accept=ext; $('query-wrap').hidden=mode!=='symbols';
  $('sample').disabled=pending;$('inspect').disabled=pending;
  $('workflow').disabled=pending;$('input').disabled=pending;$('symbol-query').disabled=pending;
  $('status').textContent=pending?t('job.running'):result?t(states[result.state]||'job.genericError'):t('health.notRun');
  $('ready').textContent=result?.verified===1&&result?.agent_ready?t('health.agentLocalOnly'):'';
  $('jobid').textContent=result?.job_id?t('job.id',{job:result.job_id}):'';
  $('telemetry').textContent=result?.telemetry&&'ai_calls' in result.telemetry?t('intro.telemetry',
      {cache:String(result.cache_hits||0),commands:String(result.telemetry.external_process_logs||0),ai:String(result.telemetry.ai_calls)}):'';
  $('receipt').hidden=!result?.job_id||!['REVIEW_REQUIRED','DONE'].includes(result.state);
  if(!$('receipt').hidden)$('receipt').href='api/receipt/'+result.job_id;
  $('tool-status').textContent=node.state==='READY'?t('dep.nameVersion',{tool:'Node.js',version:node.version}):t('dep.nodeStatus');
  $('offer').hidden=!(node.state==='MISSING'&&node.auto_install_supported===true);
  paintCatalog();
  paintUpdates();
}
async function run(which){
  if(pending)return;
  const workflow=wf(), f=$('input').files[0], query=$('symbol-query').value;
  if(which==='inspect'&&!f){ $('status').textContent=t('job.selectFile');return; }
  pending=true;result=null;paint();
  let response;
  try{
    if(which==='sample')response=await post('api/self-test',{workflow});
    else{
      if(f.size>12000000)throw Error();
      const data=await f.arrayBuffer(), bytes=new Uint8Array(data);let raw='';
      for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
      response=await post('api/inspect',{workflow,filename:f.name,bytes:btoa(raw),...(workflow==='WF-GAMEPLAY'?{query}: {})});
    }
  }catch{response={state:'BLOCKED'};}
  if(wf()===workflow)result=response;
  pending=false;paint();
  if(which==='sample')await refreshCatalog();
}
$('locale').onchange=async()=>{const selected=$('locale').value;try{lang=(await post('api/locale',{locale:selected})).locale;}catch{}paint();};
$('workflow').onchange=()=>{result=null;$('input').value='';paint();};
$('sample').onclick=()=>run('sample');$('inspect').onclick=()=>run('inspect');
$('offer').onclick=async()=>{
 try{
  const data=await post('api/tool-offer',{tool:'node'});
  if(data.state!=='CONSENT_REQUIRED'||!data.nonce)throw Error();
  offer=data;$('offerinfo').textContent=t('dep.offerDetails',{version:data.version,bytes:String(data.bytes),sha:data.sha256});
  $('offerurl').textContent=data.url;$('consent').showModal();$('decline').focus();
 }catch{$('tool-status').textContent=t('dep.nodeStatus');}
};
function decline(){const n=offer?.nonce;offer=null;if(n)post('api/tool-decline',{tool:'node',nonce:n}).catch(()=>{});}
$('decline').onclick=()=>{$('consent').close();decline();};
$('consent').addEventListener('cancel',decline);
$('approve').onclick=async()=>{
 if(!offer||pending)return;const approved=offer.nonce;$('consent').close();offer=null;pending=true;paint();
 try{await post('api/tool-install',{tool:'node',nonce:approved,consent:true});}catch{}
 try{node=await get('api/tools');}catch{}
 await refreshCatalog();
 pending=false;paint();
};
const displayedDefault=row=>row.category!=='placeholder'&&row.id!=='Blender Python';
const sourceRows=()=> (catalog?.rows||[]).filter(row=>$('tools-full-catalog').checked||displayedDefault(row));
const listRows=()=> sourceRows().filter(row=>{
 const scope=$('tool-scope').value;
 return (scope==='all'||row.workflows.includes(scope))&&(!$('tools-missing').checked||row.state==='MISSING');
});
const autoRow=row=>catalog?.auto_install_supported===true&&row.state==='MISSING'&&row.mode==='AUTO_INSTALLABLE';
function requiredTools(){
 const activeTools=new Set((catalog?.workflows||[]).filter(w=>w.active).flatMap(w=>w.tools));
 return (catalog?.rows||[]).filter(row=>
  (row.id==='node'||row.id==='rg')&&activeTools.has(row.id)&&autoRow(row));
}
function cell(row,content){
 const c=document.createElement('td');typeof content==='string' ? c.textContent=content : c.append(content);
 row.append(c);
}
function paintCatalog(){
 const scope=$('tool-scope').value||'all';
 const options=[['all',t('toolbox.all')],...(catalog?.workflows||[]).map(x=>[x.id,x.id+' · '+t(x.active?'toolbox.active':'toolbox.reference')])];
 $('tool-scope').replaceChildren(...options.map(([value,label])=>new Option(label,value)));
 if(options.some(([value])=>value===scope))$('tool-scope').value=scope;
 const eligible=new Set((catalog?.rows||[]).filter(autoRow).map(x=>x.id));
 for(const id of selections)if(!eligible.has(id))selections.delete(id);
 const rows=listRows();
 const focused=document.activeElement?.dataset?.toolSelect;
 $('tool-rows').replaceChildren(...rows.map(tool=>{
   const tr=document.createElement('tr');tr.dataset.tool=tool.id;
   if(autoRow(tool)){
    const box=document.createElement('input');box.type='checkbox';box.checked=selections.has(tool.id);box.disabled=batchBusy;
    box.dataset.toolSelect=tool.id;box.setAttribute('aria-label',t('toolbox.select')+' '+tool.name);
    box.onchange=()=>{box.checked?selections.add(tool.id):selections.delete(tool.id);paintCatalog();};cell(tr,box);
   }else cell(tr,'—');
   cell(tr,tool.name);
   cell(tr,tool.role[lang]||tool.role.en);
   cell(tr,tool.workflows.join(', ')||t('toolbox.optional'));
   cell(tr,t('toolbox.state.'+tool.state)+(tool.version?' · '+tool.version:''));
   const setup=document.createElement('span');setup.textContent=t('toolbox.mode.'+tool.mode);
   if(tool.official_url?.startsWith('https://')){
    const source=document.createElement('a');source.href=tool.official_url;source.target='_blank';source.rel='noopener noreferrer';
    source.textContent=t('toolbox.source');setup.append(' · ',source);
   }
   cell(tr,setup);return tr;
 }));
 if(focused)$('tool-rows').querySelectorAll('[data-tool-select]').forEach(x=>{if(x.dataset.toolSelect===focused)x.focus({preventScroll:true});});
 const profile=catalog?.workflows.find(x=>x.id===scope);
 $('skills-scope').textContent=profile?t('toolbox.skills',{skills:profile.skills.join(', ')||'—'}):t('toolbox.skillsHint');
 const ready=(catalog?.workflows||[]).filter(x=>x.active&&x.ready&&(!profile||x.id===profile.id)).map(x=>x.id);
 $('toolbox-readiness').textContent=ready.length?t('toolbox.ready',{workflows:ready.join(', ')}):t('toolbox.notReady');
 $('catalog-count').textContent=t('toolbox.count',{seen:String(rows.length),total:String(sourceRows().length)});
 const needed=requiredTools();
 $('review-required-tools').disabled=batchBusy||!!batch||pending||loadingCatalog||!needed.length;
 $('toolbox-required-note').textContent=!catalog?'':catalog.auto_install_supported!==true?
  t('toolbox.requiredUnsupported'):needed.length?
  t('toolbox.requiredPlan',{tools:needed.map(row=>row.name).join(', ')}):t('toolbox.noRequired');
 $('select-all-tools').disabled=batchBusy||!rows.some(autoRow);
 $('review-tools').disabled=batchBusy||!!batch||pending||loadingCatalog||!selections.size;
 $('refresh-tools').disabled=batchBusy||loadingCatalog;
 const state=batchResult?.state;
 $('toolbox-status').textContent=batchBusy?t('toolbox.working'):state?t('toolbox.result.'+state):'';
 if(batchResult?.tools?.length)$('toolbox-status').append(' '+batchResult.tools.map(x=>x.tool+': '+t('toolbox.state.'+x.state)+(x.state==='FAILED'&&x.reason?' ['+x.reason+']':'')).join('; '));
 const checks=Object.entries(batchResult?.self_tests||{});
 if(checks.length)$('toolbox-status').append(' '+checks.map(([id,result])=>id+': '+result.state).join('; '));
}
async function refreshCatalog(){
 loadingCatalog=true;paintCatalog();
 try{const value=await get('api/toolbox');if(Array.isArray(value.rows))catalog=value;}catch{}
 loadingCatalog=false;paintCatalog();
}
$('tool-scope').onchange=()=>{selections.clear();paintCatalog();};
$('tools-missing').onchange=()=>paintCatalog();
$('tools-full-catalog').onchange=()=>paintCatalog();
$('select-all-tools').onclick=()=>{
 selections.clear();listRows().filter(autoRow).forEach(x=>selections.add(x.id));paintCatalog();
};
$('refresh-tools').onclick=refreshCatalog;
async function reviewToolBatch(ids){
 if(batchBusy||batch||pending||loadingCatalog||!ids.length)return;
 batchBusy=true;batchResult=null;paintCatalog();
 try{
  const plan=await post('api/toolbox-offer',{tools:ids});
  if(plan.state!=='CONSENT_REQUIRED'||!plan.nonce||plan.items?.length!==ids.length||
     ids.some(id=>!plan.items.some(item=>item.tool===id))||
     !plan.items.every(item=>item.version&&Number.isSafeInteger(item.bytes)&&item.bytes>0&&
      /^[a-f0-9]{64}$/.test(item.sha256)&&item.url?.startsWith('https://')))throw Error();
  $('toolbox-offer-items').replaceChildren(...plan.items.map(x=>{
   const li=document.createElement('li');
   const name=catalog.rows.find(row=>row.id===x.tool)?.name||x.tool;
   li.textContent=name+' · '+t('toolbox.offerDetails',{version:x.version,bytes:String(x.bytes),sha:x.sha256})+' · '+x.url;
   return li;
  }));
  batch=plan;
  $('toolbox-dialog').showModal();$('toolbox-decline').focus();
 }catch{batch=null;batchResult={state:'FAILED'};}
 batchBusy=false;paintCatalog();
}
$('review-required-tools').onclick=()=>reviewToolBatch(requiredTools().map(row=>row.id));
$('review-tools').onclick=()=>reviewToolBatch([...selections]);
function declineBatch(){
 const nonce=batch?.nonce;batch=null;
 if(nonce)post('api/toolbox-decline',{nonce}).catch(()=>{});
 batchResult={state:'DECLINED'};paintCatalog();
}
$('toolbox-decline').onclick=()=>{$('toolbox-dialog').close();declineBatch();};
$('toolbox-dialog').addEventListener('cancel',declineBatch);
$('toolbox-confirm').onclick=async()=>{
 if(!batch||batchBusy)return;
 const nonce=batch.nonce;batch=null;$('toolbox-dialog').close();
 batchBusy=true;paintCatalog();
 try{batchResult=await post('api/toolbox-confirm',{nonce,consent:true});}catch{batchResult={state:'FAILED'};}
 selections.clear();batchBusy=false;await refreshCatalog();
};
let updates=null, updateBusy=false, updateTimer;
function paintUpdates(){
 const u=updates||{}, state=updateBusy?'CHECKING':(u.state||'IDLE');
 const busy=updateBusy||['CHECKING','DOWNLOADING'].includes(state);
 $('updates-version').textContent=t('updates.version',{version:u.current});
 if(!updateBusy)$('updates-auto').checked=u.auto===true;
 $('updates-auto').disabled=$('updates-check').disabled=!u.supported||busy;
 if(!updateBusy)$('updates-install').checked=u.install===true;
 $('updates-install').disabled=!u.can_install||!u.auto||busy;
 $('quit').disabled=busy||pending||batchBusy;
 $('updates-download').hidden=state!=='AVAILABLE'||!u.release;
 $('updates-status').textContent=t('updates.'+state);
 const info=u.release;
 $('updates-proof').textContent=info&&['AVAILABLE','STAGED','PENDING_EXIT'].includes(state)?
  info.filename+' · '+(info.size/1048576).toFixed(2)+' MiB\nSHA-256: '+info.sha256+(info.path?'\n'+info.path:''):'';
}
async function refreshUpdates(path, data){
 if(updateBusy)return;
 clearTimeout(updateTimer);
 updateBusy=true;
 if(path)paintUpdates();
 try{
  updates=await (path?post('api/updates-'+path,data):get('api/updates'));
 }catch{updates={...updates,state:'BUSY'};}
 updateBusy=false;paintUpdates();
 if(updates.supported){
  const running=['CHECKING','DOWNLOADING','BUSY'].includes(updates.state);
  if(updates.auto||running)updateTimer=setTimeout(()=>refreshUpdates(),running||path==='policy'?1200:300000);
 }
}
$('updates-auto').onchange=()=>refreshUpdates('policy',{enabled:$('updates-auto').checked});
$('updates-install').onchange=()=>refreshUpdates('install',{enabled:$('updates-install').checked});
$('quit').onclick=async()=>{
 if(updateBusy||pending||batchBusy)return;
 try{
  const quitting=await post('api/quit',{});
  if(quitting.state!=='CLOSING')throw Error();
  clearTimeout(updateTimer);
  document.querySelectorAll('input,select,button').forEach(e=>e.disabled=true);
  $('quit-status').textContent=t('updates.closing');
 }catch{$('quit-status').textContent=t('updates.BUSY');}
};
$('updates-check').onclick=()=>refreshUpdates('check',{});
$('updates-download').onclick=()=>{
 const {version,sha256}=updates.release;
 refreshUpdates('download',{version,sha256,consent:true});
};
(async()=>{const setup=await get('api/locale');lang=setup.locale;maps=setup.labels;refreshUpdates();node=await get('api/tools');paint();await refreshCatalog();
 if(setup.launch_proof===true){
  function reportReady(){
   if(document.visibilityState!=='visible')return;
   document.removeEventListener('visibilitychange',reportReady);
   post('api/browser-ready',{title_matches:document.title===t('app.title'),visible:true,interactive:!navigator.webdriver}).catch(()=>{});
  }
  document.addEventListener('visibilitychange',reportReady);
  reportReady();
 }
})().catch(()=>{});
