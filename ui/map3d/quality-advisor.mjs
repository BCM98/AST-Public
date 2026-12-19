/*
 * AST Map Studio — inspection panel. Display-only; never renders extra frames and
 * never changes settings without a user click. All render totals are supplied by
 * the real viewer and are distinct from editorial heuristics.
 */
const TIERS=['low','balanced','high'];
const NAMES={low:'Nhẹ',balanced:'Cân bằng',high:'Cao'};
const CAMERAS={shore:'Bờ sen',bridge:'Mặt cầu',wide:'Toàn cảnh',plan:'Mặt bằng'};
const REFLECTION={
 'none':'Tắt phản chiếu cảnh',
 'approximate-sky':'Xấp xỉ màu trời · không vẽ pass phụ',
 'real-planar-render-target':'Phản chiếu cảnh thật · pass riêng',
};
const VISUAL={
 low:'Dùng để chỉnh bố cục trên máy yếu. Nước đơn giản, ít chi tiết nhỏ và không có phản chiếu cảnh.',
 balanced:'Dùng để làm việc hằng ngày. Nước giữ GLSL gợn sóng và xấp xỉ trời, không cần vẽ lại cả cảnh.',
 high:'Dùng khi duyệt hình bờ hồ. Giữ phản chiếu cảnh thật và chi tiết tiền cảnh; so lại ở cùng góc máy.',
};
const EDITORIAL=[
 'Vật liệu: giữ mặt gỗ, lá sen và nước tách nét. Giảm gợn nếu bóng cầu bị vỡ khó đọc.',
 'Chiều sâu: kiểm vật gần còn rõ và núi xa dịu hơn. Đừng tăng sương đến mức che mất nhịp cầu.',
 'So sánh đúng: giữ cùng góc máy và kích thước cửa sổ. Bản đồ lưới kiểm đường đi, không chấm hình hay vật lý.',
];
export const QUALITY_ADVISOR_CSS=`
[data-quality-advisor]{position:absolute;z-index:4;right:25px;top:77px;width:min(410px,calc(100% - 36px));box-sizing:border-box;max-height:calc(100% - 148px);overflow:auto;overscroll-behavior:contain;margin:0;padding:14px 15px 12px;background:#122421f5;color:#f8f5e9;border:1px solid #a59e759c;border-radius:9px;box-shadow:0 8px 36px #0b171866;font:13px/1.42 system-ui,sans-serif;scrollbar-color:#6c8175 #132623}
[data-quality-advisor][hidden]{display:none!important}
[data-quality-advisor] *{box-sizing:border-box}
[data-quality-advisor] h2{font:600 20px/1.17 Georgia,serif;margin:3px 0 0;letter-spacing:-.015em}
[data-quality-advisor] h3{font-size:13px;letter-spacing:.006em;margin:11px 0 5px}
[data-quality-advisor] p{margin:4px 0}
#quality-advisor-header{position:static;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;border:0;border-radius:0;background:none;text-shadow:none;padding:0}
#quality-advisor-header .qa-eyebrow{font-size:10px;letter-spacing:.1em;color:#e4d8a7;text-transform:uppercase}
[data-quality-advisor] .qa-scale{display:flex;gap:5px;flex-wrap:wrap;margin:.32rem 0}
[data-quality-advisor] .qa-scale button{font-weight:600;border:1px solid #697e6f;background:#18312b;color:#f3f3e3}
[data-quality-advisor] .qa-scale[hidden]{display:none}
[data-quality-advisor] .qa-scale button[aria-pressed=true]{background:#e3d1ae;color:#102d23;border-color:#e3d1ae}
[data-quality-advisor] button:focus-visible,[data-quality-advisor] summary:focus-visible,[data-quality-advisor-toggle]:focus-visible{outline:2px solid #ffdc95;outline-offset:2px}
[data-quality-advisor] .qa-copy,[data-quality-advisor] .qa-preset-copy{color:#d3ddd3;line-height:1.4}
[data-quality-advisor] .qa-copy{font-size:11.5px}
[data-quality-advisor] .qa-preset-copy{min-height:2.7em}
[data-quality-advisor] .qa-measure{background:#20372f;border:1px solid #50665b;border-radius:6px;padding:7px 10px}
[data-quality-advisor] dl{margin:.35rem 0;display:grid;grid-template-columns:minmax(8em,1.3fr) minmax(5em,1fr);gap:4px 8px;align-items:baseline}
[data-quality-advisor] dt{color:#d5dfd6}
[data-quality-advisor] dd{margin:0;text-align:right;overflow-wrap:anywhere;color:#f3e8bc;font-weight:672;font-variant-numeric:tabular-nums}
[data-quality-advisor] .qa-method{font-size:11px;color:#d2dacf}
[data-quality-advisor] .qa-rec{border-left:3px solid #c6d8a4;padding:4px 0 4px 9px;margin-bottom:.35rem}
[data-quality-advisor] .qa-rec strong{display:block}
[data-quality-advisor] .qa-rec ul,[data-quality-advisor] details ul{margin:.26rem 0;padding-left:1.3rem;color:#d4ded5}
[data-quality-advisor] details summary{color:#e5d7ab;cursor:pointer;padding:.22rem 0;list-style-position:inside}
[data-quality-advisor] details li{margin:.29rem 0}
[data-quality-advisor] .qa-look > label{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:3px 8px;margin:5px 0}
[data-quality-advisor] input[type=range]{grid-column:1/-1;width:100%;accent-color:#c6d8a4}
[data-quality-advisor] .qa-tag{display:inline-block;margin-left:5px;color:#d2dbb0;padding:1px 4px;border:1px solid #77917b;border-radius:4px;font-size:10px;font-weight:normal;vertical-align:1px}
@media(max-width:750px){[data-quality-advisor]{right:8px;top:108px;width:min(395px,calc(100% - 16px));max-height:calc(100% - 218px);padding:10px 11px}.topright [data-quality-advisor-toggle]{max-width:11em}}
@media(max-height:610px){[data-quality-advisor]{max-height:calc(100% - 126px)}}
@media(max-width:375px){.topright{max-width:calc(100% - 16px);flex-wrap:wrap;justify-content:flex-end}}
`;

const LOCALE='vi-VN';
const num=(x,max=0)=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x.toLocaleString(LOCALE,{maximumFractionDigits:max}):'—';
const ms=x=>num(x,1)==='—'?'—':num(x,1)+' ms';
function add(doc, root, tag, cls, txt){
 const n=doc.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;root.append(n);return n;
}
const labelFor=tier=>NAMES[tier]||'—';
const known=(v,values)=>values.includes(v);
const isVisible=doc=>doc.visibilityState!=='hidden'&&!doc.body.classList.contains('clean');
const APPEARANCE={
 exposure:{label:'Phơi sáng',min:.75,max:1.35,step:.01,def:1.06},
 fogDensity:{label:'Mật độ sương',min:0,max:.026,step:.001,def:.012},
 rippleStrength:{label:'Độ gợn nước',min:0,max:2,step:.05,def:1},
 waveSpeed:{label:'Tốc độ nước',min:0,max:2,step:.05,def:1},
 reflectionStrength:{label:'Độ phản chiếu',min:0,max:1.5,step:.05,def:1},
};

export function createQualityAdvisor(target,{onQuality,onView,onApply,onOpen,applyAppearance,appearanceKeys=[]}={}){
 const doc=target?.ownerDocument; const applyPreset=onQuality;
 if(!doc||!target)throw Error('Missing Map Studio advisor mount.');
 if(doc.querySelector('[data-quality-advisor]'))throw Error('Map Studio advisor already mounted.');
 if(!doc.getElementById('quality-advisor-css')){const css=add(doc,doc.head,'style',null,QUALITY_ADVISOR_CSS);css.id='quality-advisor-css';}
 const bar=doc.querySelector('.topright')||doc.body;
 const externalToggle=doc.getElementById('toggle-advisor');
 const toggle=externalToggle||add(doc,bar,'button',null,'Tham vấn hình ảnh');toggle.type='button';toggle.dataset.qualityAdvisorToggle='';
 if(!externalToggle)toggle.id='quality-advisor-toggle';
 const panel=target;panel.classList.add('hud');panel.hidden=true;panel.id ||= 'quality-advisor';panel.dataset.qualityAdvisor='';panel.setAttribute('aria-labelledby','quality-advisor-heading');
 toggle.setAttribute('aria-controls',panel.id);toggle.setAttribute('aria-expanded','false');
 const heading=add(doc,panel,'header');heading.id='quality-advisor-header';
 const titleGroup=add(doc,heading,'div');
 add(doc,titleGroup,'div','qa-eyebrow','AST · Map Studio');
 const title=add(doc,titleGroup,'h2',null,'Tham vấn hình ảnh');title.id='quality-advisor-heading';
 const hide=add(doc,heading,'button',null,'Đóng');hide.type='button';hide.setAttribute('aria-label','Đóng tham vấn hình ảnh');
 add(doc,panel,'p','qa-copy','Đọc mức tải của góc đang xem và thử cấu hình khác. Không có điểm số chấm cảnh đẹp.');
 add(doc,panel,'h3',null,'Mức chất lượng');
 const buttons=add(doc,panel,'div','qa-scale');
 const map={};for(const tier of TIERS){const b=add(doc,buttons,'button',null,labelFor(tier));b.type='button';b.dataset.advisorTier=tier;b.setAttribute('aria-pressed','false');b.disabled=typeof applyPreset!=='function';b.addEventListener('click',()=>applyPreset?.(tier));map[tier]=b;}
 const preset=add(doc,panel,'p','qa-preset-copy','');
 const views=add(doc,panel,'div','qa-scale');views.hidden=true;
 views.setAttribute('aria-label','Góc xem để đối chiếu');
 let viewKey=null;const viewButtons=new Map();
 function setViews(ids,id){
  if(typeof onView!=='function'||!Array.isArray(ids))return;
  const next=ids.filter((k,i)=>Object.hasOwn(CAMERAS,k)&&ids.indexOf(k)===i);const key=next.join('|');
  if(key!==viewKey){views.replaceChildren();viewButtons.clear();viewKey=key;
   for(const k of next){const b=add(doc,views,'button',null,CAMERAS[k]);b.type='button';b.dataset.advisorView=k;
    b.addEventListener('click',()=>onView(k));viewButtons.set(k,b);}views.hidden=!next.length;
  }
  for(const [k,b] of viewButtons)b.setAttribute('aria-pressed',String(k===id));
 }
 const controls={};
 if(typeof applyAppearance==='function'&&appearanceKeys.some(k=>Object.hasOwn(APPEARANCE,k))){
   const app=add(doc,panel,'details','qa-look');add(doc,app,'summary',null,'Chỉnh trực tiếp cảnh đang xem');
   for(const key of [...new Set(appearanceKeys)]){const spec=APPEARANCE[key];if(!Object.hasOwn(APPEARANCE,key))continue;
    const label=add(doc,app,'label'),id='quality-advisor-'+key;label.htmlFor=id;add(doc,label,'span',null,spec.label);
    const output=add(doc,label,'output',null,String(spec.def));output.htmlFor=id;
    const input=add(doc,label,'input');input.type='range';input.id=id;input.min=String(spec.min);input.max=String(spec.max);input.step=String(spec.step);input.value=String(spec.def);
    input.addEventListener('input',()=>{const val=Number(input.value);output.value=num(val,3);applyAppearance(key,val);});controls[key]={input,output,spec};
   }
   add(doc,app,'p','qa-copy','Áp dụng vào cảnh đang mở.');
 }
 const mh=add(doc,panel,'h3',null,'Đo trong trình xem');add(doc,mh,'span','qa-tag','Đo thực tế');
 const stats=add(doc,panel,'div','qa-measure');
 const context=add(doc,stats,'p','qa-copy','Chưa có dữ liệu. Chờ khung hình hiển thị.');
 const dt=add(doc,stats,'dl');
 const names=[
  ['cpu','CPU gửi lệnh vẽ (trung vị)'],['p90','CPU gửi lệnh vẽ (P90)'],['draws','Lệnh vẽ / khung'],['triangles','Tam giác gửi / khung'],
  ['reflect','Lệnh riêng phản chiếu'],['mode','Chế độ phản chiếu'],['viewport','Kích thước buffer'],
 ];
 const cells={};for(const [key,name] of names){add(doc,dt,'dt',null,name);const d=add(doc,dt,'dd',null,'—');d.id='qa-metric-'+key;cells[key]=d;}
 add(doc,stats,'p','qa-method','Thời gian CPU không phải thời gian GPU hay FPS. Lệnh vẽ có thể gồm nhiều pass. Tam giác gửi không phải số tam giác nhìn thấy.');
 const rh=add(doc,panel,'h3',null,'Khuyến nghị');add(doc,rh,'span','qa-tag','Quy tắc gợi ý');
 const recommend=add(doc,panel,'div','qa-rec');
 const recommendTitle=add(doc,recommend,'strong',null,'Chờ đủ mẫu');
 const reasons=add(doc,recommend,'ul');
 const visual=add(doc,panel,'details');visual.open=true;
 add(doc,visual,'summary',null,'Gợi ý bố cục, ánh sáng và nước');
 const visualReasons=add(doc,visual,'ul');
 const applyActions=add(doc,visual,'div','qa-scale');
 const settingsDetails=add(doc,panel,'details');
 add(doc,settingsDetails,'summary',null,'Thông số cảnh đang áp dụng');
 const settingsRow=add(doc,settingsDetails,'dl');
 const shownSettings={
  exposure:['Phơi sáng',3],fogDensity:['Sương',3],treeCount:['Cây trong cảnh',0],waveSpeed:['Tốc độ nước',2],
  rippleStrength:['Cường độ gợn',2],cameraPosition:['Camera (X/Y/Z)',2],cameraTarget:['Điểm nhìn (X/Y/Z)',2],
 };
 const settingsCells={};
 for(const [key,[label]] of Object.entries(shownSettings)){add(doc,settingsRow,'dt',null,label);const c=add(doc,settingsRow,'dd',null,'—');c.dataset.setting=key;settingsCells[key]=c;}
 const note=add(doc,panel,'details');
 add(doc,note,'summary',null,'Tiêu chí duyệt hình thủ công');
 const list=add(doc,note,'ul');for(const item of EDITORIAL)add(doc,list,'li',null,item);
 let tierNow=null,previous=null,focusBack=null;
 function setQuality(tier){
  if(!known(tier,TIERS))return;
  if(tierNow===tier)return;
  tierNow=tier;
  for(const [key,b] of Object.entries(map))b.setAttribute('aria-pressed',String(key===tier));
  preset.textContent=VISUAL[tier];
 }
 function setAppearance(values){
  for(const [key,{input,output,spec}] of Object.entries(controls)){
   if(typeof values?.[key]!=='number'||!Number.isFinite(values[key]))continue;
   input.value=String(Math.min(spec.max,Math.max(spec.min,values[key])));output.value=num(Number(input.value),3);
  }
 }
 function setOpen(state){
  panel.hidden=!state;toggle.setAttribute('aria-expanded',String(state));
  if(state){focusBack=doc.activeElement;hide.focus({preventScroll:true});onOpen?.(true);}
  else{onOpen?.(false);if(focusBack&&focusBack.isConnected)focusBack.focus({preventScroll:true});focusBack=null;}
 }
 if(!externalToggle)toggle.addEventListener('click',()=>setOpen(panel.hidden));
 const close=()=>{if(externalToggle&&!panel.hidden)toggle.click();else setOpen(false);};
 hide.addEventListener('click',close);
 panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();close();}});
 let actionsKey='';
 function update(sample={},result=sample?.recommendation){
  if(!sample||typeof sample!=='object')return;
  const raw=sample.metrics;const settings=sample.settings||sample.appearance||{};
  const m=raw?{...sample,quality:sample.quality,camera:sample.view,
   medianMs:raw.cpuSubmitP50Ms,p90Ms:raw.cpuSubmitP90Ms,samples:raw.sampleCount,paused:raw.paused,
   draws:raw.total?.calls??raw.screen?.calls,triangles:raw.total?.triangles??raw.screen?.triangles,
   drawingWidth:raw.drawingWidth,drawingHeight:raw.drawingHeight,
   reflectionDraws:raw.reflection?.calls,reflectionMode:settings.reflectionMode,cadenceMs:raw.cadenceMs,
  }:sample;
  setQuality(m.quality);setViews(sample.availableViews,sample.view);
  setAppearance(settings);
  const settingsValues={};
  for(const [key,[,dec]] of Object.entries(shownSettings)){
   let val=settings[key];if(val&&typeof val==='object'&&!Array.isArray(val))val=[val.x,val.y,val.z];
   settingsValues[key]=Array.isArray(val)&&val.length===3&&val.every(Number.isFinite)?val.map(v=>v.toLocaleString(LOCALE,{maximumFractionDigits:dec})).join(' / '):num(val,dec);
  }
  const samples=num(m.samples),cam=typeof m.camera==='string'?(CAMERAS[m.camera]||'Góc tùy chỉnh'):'';
  const scope=[cam,m.samples>0?samples+' mẫu trong lượt đo':'Chờ đủ mẫu',m.paused?'Tạm dừng':null].filter(Boolean).join(' · ');
  const drawValue=m.cumulative===false?m.screenDraws:m.draws;
  const triValue=m.cumulative===false?m.screenTriangles:m.triangles;
  const reflectNum=typeof m.reflectionDraws==='number'?num(m.reflectionDraws):'—';
  const configured=Object.hasOwn(REFLECTION,m.reflectionMode)?REFLECTION[m.reflectionMode]:
    (m.reflectionActive?'Pass riêng được lấy mẫu':'Chưa xác nhận');
  const width=num(m.drawingWidth),height=num(m.drawingHeight);
  const flattened={
   cpu:ms(m.medianMs),p90:ms(m.p90Ms),draws:num(drawValue),triangles:num(triValue),
   reflect:reflectNum,mode:configured,viewport:width==='—'||height==='—'?'—':width+' × '+height+' px',
  };
  const guidance=Array.isArray(sample.guidance)?sample.guidance.filter(g=>g&&typeof g.label==='string').slice(0,4):[];
  const advice=known(result?.tier,TIERS)?labelFor(result.tier):(m.samples>0?'Chưa đủ căn cứ để đổi mức':'Chờ đủ mẫu');
  const why=(Array.isArray(result?.reasons)?result.reasons.filter(r=>typeof r==='string').slice(0,3):[]).map(r=>r.slice(0,220));
  const confidence=result?.confidence==='low'?' · độ tin cậy thấp':'';
  const enabled=typeof onApply==='function'?guidance.filter(({action:a})=>a&&typeof a==='object'&&a.type==='appearance'&&['rippleStrength','waveSpeed'].includes(a.key)&&Number.isFinite(a.value)&&a.value>=0&&a.value<=2):[];
  const newKey=JSON.stringify([enabled,guidance]);
  if(newKey!==actionsKey){actionsKey=newKey;applyActions.replaceChildren();visualReasons.replaceChildren();
   for(const g of guidance){
    const li=add(doc,visualReasons,'li');
    add(doc,li,'strong',null,g.label.slice(0,90));
    const detail=[g.detail,typeof g.action==='string'?g.action:null].filter(x=>typeof x==='string'&&x.trim()).join(' · ');
    if(detail)li.append(doc.createTextNode(' · '+detail.slice(0,230)));
   }
   if(!guidance.length)add(doc,visualReasons,'li',null,'Gợi ý cho góc hiện tại sẽ hiện khi dữ liệu có sẵn.');
   for(const g of enabled){const b=add(doc,applyActions,'button',null,g.label.slice(0,78));b.type='button';b.dataset.advisorApply='';
    b.addEventListener('click',()=>onApply(g.action));}
  }
  const change=JSON.stringify([scope,flattened,advice,confidence,why,settingsValues]);
  if(change===previous)return;
  previous=change;context.textContent=scope;
  for(const [key,text] of Object.entries(settingsValues))settingsCells[key].textContent=text;
  for(const [key,text] of Object.entries(flattened))cells[key].textContent=text;
  recommendTitle.textContent=advice+confidence;
  reasons.replaceChildren(...why.map(text=>{const li=doc.createElement('li');li.textContent=text;return li;}));
  panel.dataset.samples=String(m.samples??0);
 }
 return {element:panel,toggle,update,setQuality,setAppearance,setOpen,wantsSamples:()=>!panel.hidden&&isVisible(doc)};
}
export const mountQualityAdvisor=createQualityAdvisor;
