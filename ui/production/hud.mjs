// AST offline HUD authoring. Recipes are data, never interpreted as HTML, URLs or CSS.
export const HUD_SCHEMA='ast.game-hud/1';
const MAX_BYTES=16*1024;
const POSITIONS=Object.freeze([
 ['top-left','Trên trái'],['top-center','Trên giữa'],['top-right','Trên phải'],
 ['bottom-left','Dưới trái'],['bottom-center','Dưới giữa'],['bottom-right','Dưới phải'],
]);
const VIEWPORTS=['desktop','wide','mobile'];
export const DEFAULT_HUD=Object.freeze({
 schema:HUD_SCHEMA,title:'Lữ khách Đào Nguyên',viewport:'desktop',accent:'#d8e6af',scale:100,
 health:76,healthPosition:'top-left',objective:'Qua cầu gỗ, tìm đến bờ hồ sen',objectivePosition:'top-right',
 primaryAction:'Tương tác',secondaryAction:'Kỹ năng',actionsPosition:'bottom-center'
});
const fieldLimits=Object.freeze({title:48,objective:104,primaryAction:24,secondaryAction:24});
const markerKeys=['healthPosition','objectivePosition','actionsPosition'];
const allowed=Object.keys(DEFAULT_HUD);
const controlsByKey={
 title:'hud-title',viewport:'hud-viewport',accent:'hud-color',scale:'hud-scale',health:'hud-health',
 healthPosition:'hud-health-position',objective:'hud-objective',objectivePosition:'hud-objective-position',
 primaryAction:'hud-action-primary',secondaryAction:'hud-action-secondary',actionsPosition:'hud-actions-position'
};
const FIELDS=/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const fail=message=>{throw new Error(message);};
const safeLabel=(key,value)=>{
 if(typeof value!=='string'||FIELDS.test(value)||value.length>fieldLimits[key])fail('Nhãn không hợp lệ hoặc quá dài: '+key);
 return value.trim().normalize('NFC');
};
export function validateHUD(value) {
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype||
    Object.keys(value).length!==allowed.length||allowed.some(k=>!Object.hasOwn(value,k))||
    value.schema!==HUD_SCHEMA)fail('Tệp không đúng cấu trúc ast.game-hud/1.');
 const out={schema:HUD_SCHEMA};
 for(const key of allowed.slice(1)){
   const v=value[key];
   if(Object.hasOwn(fieldLimits,key)){out[key]=safeLabel(key,v);continue;}
   if(markerKeys.includes(key)){
      if(!POSITIONS.some(([pos])=>pos===v))fail('Vị trí khối HUD không hỗ trợ.');
      out[key]=v;continue;
   }
   if(key==='viewport'){if(!VIEWPORTS.includes(v))fail('Tỷ lệ màn hình không hỗ trợ.');}
   else if(key==='accent'){if(typeof v!=='string'||!/^#[0-9a-fA-F]{6}$/.test(v))fail('Màu nhấn phải là mã #RRGGBB.');}
   else if(key==='health'){if(!Number.isInteger(v)||v<0||v>100)fail('Sinh lực phải là số nguyên 0–100.');}
   else if(key==='scale'){if(!Number.isInteger(v)||v<75||v>125)fail('Cỡ HUD phải là số nguyên 75–125%.');}
   out[key]=key==='accent'?v.toLowerCase():v;
 }
 return out;
}
export function serializeHUD(value){return JSON.stringify(validateHUD(value),null,2)+'\n';}
export function parseHUD(raw){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).length>MAX_BYTES)fail('Tệp JSON phải nhỏ hơn hoặc bằng 16 KB.');
 let parsed;
 try{parsed=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{fail('Không đọc được JSON.');}
 return validateHUD(parsed);
}
export const HUD_CSS=`
.ast-hud{position:absolute;inset:0;display:grid;grid-template: auto minmax(.15em,1fr) auto/minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);row-gap:.35em;column-gap:.4em;padding:.76em;pointer-events:none;box-sizing:border-box;overflow:hidden;font-size:calc(clamp(.66rem,2.1cqi,1rem) * var(--hud-scale));font-family:ui-sans-serif,system-ui,sans-serif;color:#f4f5e9;line-height:1.3}
.ast-hud__slot{display:flex;flex-direction:column;gap:.31em;min-width:0;width:max-content;max-width:145%;align-items:stretch}
.ast-hud__slot[data-pos="top-left"]{grid-area:1/1;justify-self:start}
.ast-hud__slot[data-pos="top-center"]{grid-area:1/2;justify-self:center}
.ast-hud__slot[data-pos="top-right"]{grid-area:1/3;justify-self:end}
.ast-hud__slot[data-pos="bottom-left"]{grid-area:3/1;justify-self:start;align-self:end}
.ast-hud__slot[data-pos="bottom-center"]{grid-area:3/2;justify-self:center;align-self:end}
.ast-hud__slot[data-pos="bottom-right"]{grid-area:3/3;justify-self:end;align-self:end}
.ast-hud__slot[data-pos$="center"]{max-width:100%}
.ast-hud__panel{box-sizing:border-box;min-width:0;padding:.43em .59em;border:1px solid color-mix(in srgb,var(--hud-accent) 55%,transparent);border-radius:.32em;background:rgba(13,27,26,.92);box-shadow:0 .18em .55em #08121070;overflow-wrap:anywhere}
.ast-hud__panel--health{min-width:7.4em;max-width:13.2em}
.ast-hud__panel--task{max-width:13.8em}
.ast-hud__panel--actions{max-width:15em}
.ast-hud__cap{display:block;font-size:.62em;font-weight:770;letter-spacing:.095em;text-transform:uppercase;color:var(--hud-accent);margin-bottom:.13em}
.ast-hud__title{margin:.05em 0 .34em;font-size:.89em;font-weight:680;line-height:1.14}
.ast-hud__small{color:#dbe2d0;font-size:.71em}
.ast-hud__healthLine{display:flex;gap:.45em;align-items:center}
.ast-hud__meter{appearance:none;display:block;min-width:0;flex:1;width:4em;height:.31em;border:0;border-radius:.2em;background:#35443d;color:var(--hud-accent);overflow:hidden}
.ast-hud__meter::-webkit-progress-bar{background:#35443d}
.ast-hud__meter::-webkit-progress-value{background:var(--hud-accent)}
.ast-hud__meter::-moz-progress-bar{background:var(--hud-accent)}
.ast-hud__actions{display:flex;align-items:center;gap:.29em .55em;flex-wrap:wrap;margin:0;padding:0;list-style:none}
.ast-hud__actions li{font-size:.74em;overflow-wrap:anywhere}
.ast-hud__actions kbd{font-size:.92em;display:inline-block;margin-right:.28em;min-width:1em;background:var(--hud-accent);color:#182522;border-radius:.15em;text-align:center;padding:0 .2em;font-weight:800}
@container (max-width:430px){
 .ast-hud{grid-template-columns:minmax(0,1fr) minmax(0,.1fr) minmax(0,1fr);column-gap:.27em;padding:.6em}
 .ast-hud__slot{max-width:100%}.ast-hud__slot[data-pos$="center"]{max-width:min(18em,78cqi)}
 .ast-hud__panel--health{min-width:5.8em}
}
`;
// Prevent overlapping slots: use whole safe row with slot widths, rather than negative positioning.
const HUD_COLLISION_CSS=`
.ast-hud{display:flex;flex-direction:column;align-items:stretch;justify-content:space-between}
.ast-hud__row{display:flex;justify-content:space-between;align-items:flex-start;gap:.4em;min-width:0}
.ast-hud__row[data-edge=bottom]{align-items:flex-end}
.ast-hud__slot{max-width:none;display:flex;flex:0 1 auto}
.ast-hud__slot[data-pos$=left]{margin-right:auto}
.ast-hud__slot[data-pos$=right]{margin-left:auto}
.ast-hud__slot[data-pos$=center]{margin-inline:auto;max-width:78%}
.ast-hud__slot[data-pos$=center]:not(:only-child){max-width:42%}
.ast-hud__panel--health{min-width:0}
`;
export const HUD_STYLES=HUD_CSS+HUD_COLLISION_CSS;

function el(doc,name,cls,text){const n=doc.createElement(name);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
export function createHUDOverlay(doc,value) {
 const cfg=validateHUD(value), root=el(doc,'div','ast-hud');
 root.style.setProperty('--hud-accent',cfg.accent); root.style.setProperty('--hud-scale',String(cfg.scale/100));
 const health=el(doc,'section','ast-hud__panel ast-hud__panel--health');health.setAttribute('aria-label','Sinh lực');
 health.append(el(doc,'span','ast-hud__cap','Sinh lực'),el(doc,'p','ast-hud__title',cfg.title||'Nhân vật'));
 const healthLine=el(doc,'div','ast-hud__healthLine'), meter=el(doc,'progress','ast-hud__meter');meter.max=100;meter.value=cfg.health;meter.setAttribute('aria-label','Sinh lực');
 healthLine.append(meter,el(doc,'span','ast-hud__small',cfg.health+'%'));health.append(healthLine);
 const task=el(doc,'section','ast-hud__panel ast-hud__panel--task');task.setAttribute('aria-label','Nhiệm vụ');task.append(el(doc,'span','ast-hud__cap','Nhiệm vụ'),el(doc,'span','ast-hud__small',cfg.objective||'Chưa có mục tiêu'));
 const actions=el(doc,'section','ast-hud__panel ast-hud__panel--actions');actions.setAttribute('aria-label','Phím hành động');
 const actionList=el(doc,'ul','ast-hud__actions');
 for(const [key,label] of [['E',cfg.primaryAction],['Q',cfg.secondaryAction]]){if(!label)continue;const li=el(doc,'li');li.append(el(doc,'kbd',null,key),doc.createTextNode(label));actionList.append(li);}
 actions.append(actionList);
 const widgets=[[cfg.healthPosition,health],[cfg.objectivePosition,task]];
 if(actionList.childElementCount)widgets.push([cfg.actionsPosition,actions]);
 for(const edge of ['top','bottom']){
   const row=el(doc,'div','ast-hud__row');row.dataset.edge=edge;root.append(row);
   for(const [pos] of POSITIONS){
    if(!pos.startsWith(edge))continue;
    const matches=widgets.filter(([position])=>position===pos);
    if(!matches.length)continue;const slot=el(doc,'div','ast-hud__slot');slot.dataset.pos=pos;slot.append(...matches.map(([,widget])=>widget));row.append(slot);
   }
 }
 return root;
}
export function standaloneHUD(doc,value){
 const layout=createHUDOverlay(doc,value);
 return '<!doctype html>\n<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>AST HUD</title><style>html,body{margin:0;min-height:100%;} .hud-surface{position:relative;container-type:inline-size;min-height:100vh;min-height:100svh;width:100%}'+HUD_STYLES+'</style></head><body><main class="hud-surface">'+layout.outerHTML+'</main></body></html>\n';
}
function download(doc,data,kind,name){
 const url=URL.createObjectURL(new Blob([data],{type:kind})),link=el(doc,'a');link.href=url;link.download=name;doc.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function mount(doc){
 if(!doc.getElementById('hud-preview'))return;
 const form=Object.fromEntries(Object.entries(controlsByKey).map(([name,id])=>[name,doc.getElementById(id)]));
 const status=doc.getElementById('hud-status'),stage=doc.getElementById('hud-preview'),target=doc.getElementById('hud-overlay');
 // The AST page loads the same HUD_STYLES from hud-runtime.css under its strict style policy.
 const message=(text,error=false)=>{status.textContent=text;status.dataset.error=String(error);};
 for(const key of markerKeys)for(const [value,label] of POSITIONS){const option=el(doc,'option',null,label);option.value=value;form[key].append(option);}
 function render(){
  const cfg=validateHUD({schema:HUD_SCHEMA,...Object.fromEntries(Object.entries(form).map(([key,input])=>[key,key==='health'||key==='scale'?Number(input.value):input.value]))});
  stage.dataset.viewport=cfg.viewport;
  doc.getElementById('hud-scale-value').value=cfg.scale+'%';doc.getElementById('hud-health-value').value=cfg.health+'%';
  target.replaceChildren(createHUDOverlay(doc,cfg));return cfg;
 }
 function apply(cfg){for(const [key,input] of Object.entries(form))input.value=cfg[key];return render();}
 apply(DEFAULT_HUD);
 for(const input of Object.values(form)){
   const update=()=>{try{render();message('');}catch(error){message(error.message,true);}};
   input.addEventListener('input',update);input.addEventListener('change',update);
 }
 doc.getElementById('hud-export').addEventListener('click',()=>{try{download(doc,serializeHUD(render()),'application/json;charset=utf-8','ast-game-hud.json');message('Đã lưu cấu hình HUD.');}catch(error){message(error.message,true);}});
 doc.getElementById('hud-html').addEventListener('click',()=>{try{download(doc,standaloneHUD(doc,render()),'text/html;charset=utf-8','ast-game-hud.html');message('Đã xuất HTML lớp phủ trong suốt.');}catch(error){message(error.message,true);}});
 doc.getElementById('hud-reset').addEventListener('click',()=>{apply(DEFAULT_HUD);message('Đã khôi phục bố cục mẫu.');});
 doc.getElementById('hud-import').addEventListener('change',async(event)=>{
  const input=event.currentTarget,file=input.files[0]; if(!file)return;
  try{if(!/\.json$/i.test(file.name)||file.size>MAX_BYTES)fail('Chọn tệp .json không quá 16 KB.');
   apply(parseHUD(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())));message('Đã mở cấu hình HUD.');}
  catch(error){message(error.message,true);}finally{input.value='';}
 });
}
if(typeof document!=='undefined')mount(document);
