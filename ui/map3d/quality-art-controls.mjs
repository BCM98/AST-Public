import {validateArtPreset,ART_PRESET_KEY} from './quality-preset.mjs';
const shelfKey='ast.map3d.art-shelf/1',limit=12,MAX=32768;
export function installArtControls(doc,{capture,apply,settings,adjust,notify,open}){
 const get=id=>doc.getElementById(id),el=get('art-panel'),saved=get('art-saved'),name=get('art-name'),file=get('art-file');let records=[];
 function read(){try{const arr=JSON.parse(localStorage.getItem(shelfKey)||'[]');if(Array.isArray(arr))records=arr.slice(0,limit).map(validateArtPreset)}catch{records=[]}}
 function refresh(chosen){saved.replaceChildren();for(const v of records){const o=doc.createElement('option');o.value=o.textContent=v.name;saved.append(o)}if(chosen&&records.some(a=>a.name===chosen))saved.value=chosen;}
 function stamp(p){
  records=[p,...records.filter(v=>v.name!==p.name)].slice(0,limit);refresh(p.name);try{localStorage.setItem(shelfKey,JSON.stringify(records));localStorage.setItem(ART_PRESET_KEY,JSON.stringify(p));return true}catch{return false}
 }
 function download(p){const u=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)+'\n'],{type:'application/json'}));const a=doc.createElement('a');a.href=u;a.download=p.name.replace(/[^\p{L}\p{N} -]/gu,'').trim().slice(0,64)+'.ast-art.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),3000)}
 const update=()=>{const s=settings();for(const [k,v] of Object.entries(s)){const input=get('art-'+k);if(input){input.value=String(v);const out=get('art-val-'+k);if(out)out.textContent=String(Math.round(v*10000)/10000);}}};
 const applySaved=p=>apply(p,{keepCamera:get('art-keep-camera').checked});
 const resultText=(action,ok)=>action==='keep-incompatible'?'Đã áp dụng phong cách. Góc nhìn 512 m không có ở map này nên giữ góc hiện tại. Lưới và S/G không đổi.':action==='keep-choice'?'Đã áp dụng phong cách, giữ góc hiện tại. Lưới và S/G không đổi.':ok;
 function toggle(visible){el.hidden=!visible;get('art-toggle').setAttribute('aria-expanded',String(visible));if(visible){open();update()}}
 read();refresh();
 get('art-toggle').onclick=()=>toggle(el.hidden);get('art-close').onclick=()=>toggle(false);
 get('art-save').onclick=()=>{try{const p=capture(name.value);const cached=stamp(p);download(p);notify(cached?'Đã lưu preset và tải bản JSON. Dùng tệp trên máy hoặc bản đồ khác.':'Đã tải preset JSON. Trình duyệt không cho lưu danh sách cục bộ.')}catch(e){notify(e.message)}};
 get('art-export').onclick=()=>{try{download(capture(name.value));notify('Đã xuất cấu hình hình ảnh; bản đồ không đổi.')}catch(e){notify(e.message)}};
 file.onchange=async()=>{try{const f=file.files?.[0];if(!f)return;if(f.size>MAX)throw Error('Preset phải nhỏ hơn 32 KiB.');const p=validateArtPreset(JSON.parse((await f.text()).replace(/^\uFEFF/,'')));const action=applySaved(p);name.value=p.name;stamp(p);update();notify(resultText(action,'Đã nhập và áp dụng preset. Lưới, xuất phát và đích không đổi.'))}catch(e){notify('Không thể áp dụng: '+e.message)}finally{file.value=''}};
 get('art-apply').onclick=()=>{try{const p=records.find(v=>v.name===saved.value);if(!p){file.click();return}const action=applySaved(p);name.value=p.name;update();notify(resultText(action,'Đã áp dụng preset cho bản đồ hiện tại; giữ nguyên lưới và lộ trình.'))}catch(e){notify(e.message)}};
 for(const input of el.querySelectorAll('[data-art-param]')){const key=input.dataset.artParam;input.addEventListener(input.type==='range'&&key!=='density'?'input':'change',()=>{try{adjust(key,input.valueAsNumber);update()}catch(e){notify(e.message)}})}
 return {close:()=>toggle(false),refresh:update};
}
