'use strict';
const $=id=>document.getElementById(id);
const post=(path,data)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}).then(async r=>{const j=await r.json();if(!r.ok)throw Error('blocked');return j});
const get=path=>fetch(path).then(r=>r.json());
let lang='vi', maps={}, result=null, pending=false, offer=null, node={};
const t=(key,p={})=>(maps[lang]?.[key]||maps.en?.[key]||key).replace(/\{(\w+)\}/g,(_,k)=>p[k]||'');
const wf=()=>$('workflow').value;
const states={REVIEW_REQUIRED:'job.review',DONE:'job.done',BLOCKED:'job.genericError',FAILED:'job.genericError'};
function paint(){
  document.documentElement.lang=lang;$('locale').value=lang;document.title=t('app.title');
  document.querySelectorAll('[data-t]').forEach(e=>e.textContent=t(e.dataset.t));
  $('scope').textContent=t(wf()==='WF-IMAGE'?'workflow.imageScope':'workflow.glbScope');
  $('input').accept=wf()==='WF-IMAGE'?'.png,.jpg,.jpeg':'.glb';
  $('sample').disabled=pending;$('inspect').disabled=pending;
  $('status').textContent=pending?t('job.running'):result?t(states[result.state]||'job.genericError'):t('health.notRun');
  $('ready').textContent=result?.verified===1&&result?.agent_ready?t('health.agentLocalOnly'):'';
  $('jobid').textContent=result?.job_id?t('job.id',{job:result.job_id}):'';
  $('receipt').hidden=!result?.job_id||!['REVIEW_REQUIRED','DONE'].includes(result.state);
  if(!$('receipt').hidden)$('receipt').href='api/receipt/'+result.job_id;
  $('tool-status').textContent=node.state==='READY'?t('dep.nameVersion',{tool:'Node.js',version:node.version}):t('dep.nodeStatus');
  $('offer').hidden=!(node.state==='MISSING'&&node.auto_install_supported===true);
}
async function run(which){
  if(pending)return;
  if(which==='inspect'&&!$('input').files.length){ $('status').textContent=t('job.selectFile');return; }
  pending=true;result=null;paint();
  try{
    const workflow=wf();
    if(which==='sample')result=await post('api/self-test',{workflow});
    else{
      const f=$('input').files[0];if(f.size>12000000)throw Error();
      const data=await f.arrayBuffer(), bytes=new Uint8Array(data);let raw='';
      for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
      result=await post('api/inspect',{workflow,filename:f.name,bytes:btoa(raw)});
    }
  }catch{result={state:'BLOCKED'};}
  pending=false;paint();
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
 pending=false;paint();
};
(async()=>{const setup=await get('api/locale');lang=setup.locale;maps=setup.labels;node=await get('api/tools');paint();})().catch(()=>{});
