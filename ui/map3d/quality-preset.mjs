// Reusable and independent render profile. Never stores or mutates map layout/markers.
export const ART_SCHEMA='ast.map3d.art/1';
export const ART_STYLE='lotus-art/2';
export const ART_ASSETS=Object.freeze({generator:'ast.lotus.proc/2',materialMode:'cedar-spring'});
export const ART_PRESET_KEY='ast.map3d.saved-art/1';
const DEFAULT_NAME='Đào Nguyên · cổ trang bán hiện thực',LEVELS=new Set(['high','balanced','low']);
const WORLD_VIEWS=new Set(['overview','lookout','pass','wetland','terrace','world-plan','world-custom']);
const VIEWS=new Set(['shore','bridge','wide','plan','custom',...WORLD_VIEWS]);
function fail(label){throw new TypeError('Preset hình ảnh AST không hợp lệ: '+label+'.');}
function exact(o,fields,label){
 if(!o||typeof o!=='object')fail(label);
 const proto=Object.getPrototypeOf(o);
 if(proto!==Object.prototype&&proto!==null)fail(label);
 const descriptors=Object.getOwnPropertyDescriptors(o),names=Reflect.ownKeys(descriptors);
 if(names.length!==fields.length)fail(label);
 const clean=Object.create(null);
 for(const name of fields){
  const d=Object.hasOwn(descriptors,name)&&descriptors[name];
  if(!d||!Object.hasOwn(d,'value')||!d.enumerable)fail(label);
  clean[name]=d.value;
 }
 return clean;
}
function num(v,min,max,label){
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(label);
 return v===0?0:v;
}
function word(v,set,label){if(typeof v!=='string'||!set.has(v))fail(label);return v;}
function nameOf(v){
 if(typeof v!=='string'||v.length>192||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v)||/(?:https?:\/\/|file:\/\/|data:|javascript:)/i.test(v))fail('tên');
 const p=v.trim().normalize('NFC');
 if(!p||[...p].length>64)fail('tên');
 return p;
}
function xyz(v,label,bound){
 if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length!==3)fail(label);
 const ds=Object.getOwnPropertyDescriptors(v);
 if(Reflect.ownKeys(ds).length!==4)fail(label);
 return ['0','1','2'].map(k=>{const d=Object.hasOwn(ds,k)&&ds[k];if(!d||!Object.hasOwn(d,'value')||!d.enumerable)fail(label);return num(d.value,-bound,bound,label);});
}
export function validateArtPreset(input){
 const a=exact(input,['schema','name','style','assets','seed','quality','density','lighting','water','camera'],'cấu trúc');
 if(a.schema!==ART_SCHEMA||a.style!==ART_STYLE)fail('phiên bản hoặc kiểu cảnh');
 const b=exact(a.assets,['generator','materialMode'],'bộ asset');
 if(b.generator!==ART_ASSETS.generator||b.materialMode!==ART_ASSETS.materialMode)fail('bộ asset');
 if(!Number.isInteger(a.seed))fail('seed');
 const l=exact(a.lighting,['exposure','sunIntensity','hemiIntensity','fogDensity'],'ánh sáng');
 const w=exact(a.water,['waveSpeed','rippleStrength','reflectionStrength'],'mặt nước');
 const c=exact(a.camera,['view','position','target','fov'],'camera');
 const view=word(c.view,VIEWS,'góc nhìn'),large=WORLD_VIEWS.has(view),bound=large?1600:256;
 const position=xyz(c.position,'vị trí camera',bound),target=xyz(c.target,'điểm ngắm',bound);
 const dist=Math.hypot(...position.map((p,n)=>p-target[n]));
 if(dist<1.5||dist>(large?1300:100))fail('khoảng cách camera');
 return {schema:ART_SCHEMA,name:nameOf(a.name),style:ART_STYLE,assets:{...ART_ASSETS},seed:num(a.seed,0,2147483647,'seed'),
  quality:word(a.quality,LEVELS,'chất lượng'),density:num(a.density,.45,1.35,'mật độ'),
  lighting:{exposure:num(l.exposure,.75,1.35,'exposure'),sunIntensity:num(l.sunIntensity,1.2,3.5,'ánh nắng'),
    hemiIntensity:num(l.hemiIntensity,.7,2.2,'ánh lấp bóng'),fogDensity:num(l.fogDensity,.0004,.028,'sương')},
  water:{waveSpeed:num(w.waveSpeed,0,2,'tốc độ nước'),rippleStrength:num(w.rippleStrength,0,2,'độ gợn'),reflectionStrength:num(w.reflectionStrength,0,1.5,'phản chiếu')},
  camera:{view,position,target,fov:num(c.fov,35,70,'FOV')}
 };
}
// Enable cross-map reuse without transplanting a 512 m-only viewpoint to a smaller scene.
// The destination camera and grid are deliberately not part of this payload or its validation.
export function planArtApplication(input,{world512=false,keepCamera=false}={}){
 const preset=validateArtPreset(input);
 const cameraAction=keepCamera?'keep-choice':
  !world512&&WORLD_VIEWS.has(preset.camera.view)?'keep-incompatible':'apply';
 return {preset,cameraAction};
}
export function captureArtPreset({name=DEFAULT_NAME,profile={},settings={},camera}={}){
 const seed=profile.seed??7401;if(!Number.isInteger(seed))fail('seed');
 return validateArtPreset({schema:ART_SCHEMA,name,style:ART_STYLE,assets:{...ART_ASSETS},
  seed,quality:profile.quality??'high',density:settings.density??profile.density??1,
  lighting:{exposure:settings.exposure??1.06,sunIntensity:settings.sunIntensity??2.55,hemiIntensity:settings.hemiIntensity??1.43,fogDensity:settings.fogDensity??.012},
  water:{waveSpeed:settings.waveSpeed??profile.waveSpeed??.65,rippleStrength:settings.rippleStrength??profile.rippleStrength??.68,reflectionStrength:settings.reflectionStrength??profile.reflectionStrength??1},
  camera
 });
}
