// AST Production SFX, original offline/seeded wave synthesis, no external samples.
export const SAMPLE_RATE=44100;
export const PRESETS=Object.freeze({
  chime:Object.freeze({title:'Chuông ngọc',duration:1.15,pitch:0,gain:.64,seed:1729}),
  whoosh:Object.freeze({title:'Gió lướt',duration:.82,pitch:0,gain:.57,seed:1729}),
  impact:Object.freeze({title:'Va chạm đá',duration:.62,pitch:0,gain:.66,seed:1729})
});
const SCHEMA='ast.sfx/1',TAU=Math.PI*2;
function bounded(n,min,max){return typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;}
export function normalizeRecipe(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.schema!==SCHEMA||
    typeof value.preset!=='string'||!Object.hasOwn(PRESETS,value.preset)||
    !bounded(value.duration,.12,4)||!bounded(value.pitch,-12,12)||!bounded(value.gain,0,1)||
    !Number.isSafeInteger(value.pitch)||![value.duration,value.gain].every(v=>Math.abs(v*100-Math.round(v*100))<1e-8)||
    !bounded(value.seed,0,0xffffffff)||!Number.isSafeInteger(value.seed)){
    throw new TypeError('Cấu hình SFX không hợp lệ (ast.sfx/1).');
  }
  return {schema:SCHEMA,preset:value.preset,duration:value.duration,pitch:value.pitch,gain:value.gain,seed:value.seed};
}
function seeded(seed){
  let s=seed>>>0;
  return ()=>{s=(s+0x6d2b79f5)|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return 2*((t^t>>>14)>>>0)/4294967296-1;};
}
const clamp01=t=>Math.max(0,Math.min(1,t));
function fade(t){t=clamp01(t);return t*t*(3-2*t);}
export function renderSfx(input){
  const recipe=normalizeRecipe(input), {preset,gain,seed,duration,pitch}=recipe;
  const N=Math.round(duration*SAMPLE_RATE),samples=new Float32Array(N),ratio=2**(pitch/12),random=seeded(seed);
  let peak=0,rms=0,slow=0,fast=0,phase=0,ring=0,dc=0;
  const spread=1+.016*random(),strike=(random()+1)*.5;
  for(let i=0;i<N;i++){
    const t=i/SAMPLE_RATE,u=i/(N-1),noise=random();let v;
    if(preset==='chime'){
      const f=523.25113*ratio*spread;
      v=.82*Math.exp(-3.55*u)*Math.sin(TAU*f*t)+.38*Math.exp(-6.5*u)*Math.sin(TAU*2.755*f*t)+
        .24*Math.exp(-9.2*u)*Math.sin(TAU*4.105*f*t)+.11*Math.exp(-14*u)*Math.sin(TAU*5.42*f*t);
      v += noise*(.06+strike*.025)*Math.exp(-32*u);
    }else if(preset==='whoosh'){
      const swell=Math.sin(Math.PI*u)**1.55;
      // Smoothed noise band rises and falls in brightness with the sweep.
      const fc=Math.min(9700,(570+3900*swell)*ratio),lc=Math.min(2400,(100+650*swell)*ratio);
      slow+=(1-Math.exp(-TAU*lc/SAMPLE_RATE))*(noise-slow);
      fast+=(1-Math.exp(-TAU*fc/SAMPLE_RATE))*(noise-fast);
      phase+=TAU*(67+405*u**1.45)*ratio*spread/SAMPLE_RATE;
      v=swell*(.9*(fast-slow)+.17*Math.sin(phase+.14*Math.sin(TAU*5.4*t))*(.3+.25*u));
    }else{
      slow+=(1-Math.exp(-TAU*135*ratio/SAMPLE_RATE))*(noise-slow);
      fast+=(1-Math.exp(-TAU*2870*ratio/SAMPLE_RATE))*(noise-fast);
      phase+=TAU*(49+72*Math.exp(-14*u))*ratio*spread/SAMPLE_RATE;
      ring+=TAU*(126+20*Math.exp(-6*u))*ratio/SAMPLE_RATE;
      v=Math.exp(-7.6*u)*(.73*Math.sin(phase)+.23*Math.sin(ring))+.62*Math.exp(-16*u)*(fast-slow)+.13*Math.exp(-39*u)*noise;
    }
    // Gentle DC removal and explicit endpoints avoid clicks on trim and playback.
    dc+=.0024*(v-dc);
    const attack=preset==='impact'?.0026:preset==='chime'?.0055:.024;
    const amp=fade(t/attack)*fade((N-1-i)/(SAMPLE_RATE*Math.min(.10,duration*.24)));
    const q=(v-dc)*amp;samples[i]=q;peak=Math.max(peak,Math.abs(q));
  }
  const scale=peak>0?.78*gain/peak:0;
  peak=0;
  for(let i=0;i<N;i++){samples[i]*=scale;peak=Math.max(peak,Math.abs(samples[i]));rms+=samples[i]*samples[i];}
  return {sampleRate:SAMPLE_RATE,samples,peak,rms:Math.sqrt(rms/N),recipe};
}
export function encodeWav(sound){
  const {samples,sampleRate}=sound;
  if(!(samples instanceof Float32Array)||samples.length<1||samples.length>SAMPLE_RATE*4||
     !Number.isInteger(sampleRate)||sampleRate!==SAMPLE_RATE){throw new TypeError('Cần dữ liệu mono PCM 44.1 kHz.');}
  const end=44+2*samples.length,bytes=new Uint8Array(end),v=new DataView(bytes.buffer);
  const word=(at,t)=>{for(let i=0;i<t.length;i++)bytes[at+i]=t.charCodeAt(i);};
  word(0,'RIFF');v.setUint32(4,end-8,true);word(8,'WAVE');word(12,'fmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sampleRate,true);
  v.setUint32(28,sampleRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
  word(36,'data');v.setUint32(40,2*samples.length,true);
  for(let i=0;i<samples.length;i++){const s=samples[i];if(!Number.isFinite(s))throw new TypeError('Mẫu âm thanh không hữu hạn.');
    const c=Math.max(-1,Math.min(1,s));v.setInt16(44+2*i,Math.round(c*(c<0?32768:32767)),true);}
  return bytes;
}
function init(){
  const q=id=>document.getElementById(id),preset=q('preset'),duration=q('duration'),pitch=q('pitch'),gain=q('gain'),seed=q('seed'),status=q('status'),canvas=q('wave'),txt=q('metrics');
  let audio,voice,job=0,sound;
  const statusTo=(state,message)=>{status.dataset.state=state;status.textContent=message;};
  const fromFields=()=>normalizeRecipe({schema:SCHEMA,preset:preset.value,duration:duration.valueAsNumber,pitch:pitch.valueAsNumber,gain:gain.valueAsNumber,seed:seed.valueAsNumber});
  function setFields(r){preset.value=r.preset;duration.value=r.duration;pitch.value=r.pitch;gain.value=r.gain;seed.value=r.seed;}
  function stop(announce=false,close=false){
    job++;
    if(voice){const x=voice;voice=null;x.onended=null;try{x.stop();}catch{}x.disconnect();}
    if(close&&audio){const x=audio;audio=null;void x.close().catch(()=>{});}
    q('stop').disabled=true;
    if(announce)statusTo('ready','Đã dừng. Có thể nghe lại hoặc tải WAV.');
  }
  function draw(){
    const dpr=Math.min(devicePixelRatio||1,2),w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
    const gradient=c.createLinearGradient(0,0,w,h);gradient.addColorStop(0,'#33cfb4');gradient.addColorStop(.65,'#a2eec8');gradient.addColorStop(1,'#e7d67a');c.strokeStyle='#28474a';c.lineWidth=1;
    c.beginPath();c.moveTo(0,h/2+.5);c.lineTo(w,h/2+.5);c.stroke();
    for(let j=1;j<8;j++){c.beginPath();c.moveTo(w*j/8,0);c.lineTo(w*j/8,h);c.stroke();}
    if(!sound)return;
    const s=sound.samples,n=s.length;c.strokeStyle=gradient;c.lineWidth=1;
    c.beginPath();
    for(let x=0;x<w;x++){const a=Math.floor(x*n/w),b=Math.max(a+1,Math.floor((x+1)*n/w));let m=0,M=0;for(let i=a;i<b;i++){m=Math.min(m,s[i]);M=Math.max(M,s[i]);}
      c.moveTo(x,h/2-M*h*.59);c.lineTo(x,h/2-m*h*.59+.4);}
    c.stroke();
  }
  function update(){
    stop();
    for(const key of ['duration','pitch','gain']){const el=q(key),out=q(key+'Value');out.value=key==='duration'?el.valueAsNumber.toFixed(2)+' s':key==='gain'?Math.round(el.valueAsNumber*100)+'%':(el.valueAsNumber>0?'+':'')+el.valueAsNumber+' st';}
    try{sound=renderSfx(fromFields());txt.textContent=(sound.samples.length/sound.sampleRate).toFixed(2)+' s  •  44,1 kHz  •  Mono  •  Đỉnh '+(sound.peak? (20*Math.log10(sound.peak)).toFixed(1)+' dBFS':'−∞ dBFS');statusTo('ready','Sẵn sàng. Âm thanh chỉ phát khi bấm Nghe thử.');}
    catch(error){sound=null;txt.textContent='';statusTo('error',error.message);}
    q('play').disabled=q('download').disabled=q('saveRecipe').disabled=q('sendUnity').disabled=!sound;
    draw();
  }
  function download(data,type,name){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  preset.addEventListener('change',()=>{setFields({...PRESETS[preset.value],preset:preset.value});update();});
  for(const el of [duration,pitch,gain,seed])el.addEventListener('input',update);
  q('reset').addEventListener('click',()=>{setFields({...PRESETS[preset.value],preset:preset.value});update();});
  q('play').addEventListener('click',async()=>{
    stop();if(!sound)return;
    const current=job,data=sound,AC=window.AudioContext||window.webkitAudioContext;
    if(!AC){statusTo('error','Trình duyệt không hỗ trợ nghe thử. Vẫn có thể tải WAV.');return;}
    try{
      audio??=new AC();
      if(audio.state!=='running')await audio.resume();
      if(current!==job)return;
      const b=audio.createBuffer(1,data.samples.length,data.sampleRate);b.copyToChannel(data.samples,0);
      const node=audio.createBufferSource();node.buffer=b;node.connect(audio.destination);voice=node;
      node.onended=()=>{if(voice===node){voice=null;node.disconnect();q('stop').disabled=true;statusTo('ready','Đã phát xong.');}};
      node.start();q('stop').disabled=false;statusTo('playing','Đang phát '+PRESETS[data.recipe.preset].title+'…');
    }catch(error){if(current===job)statusTo('error','Không nghe thử được. Vẫn có thể tải WAV.');}
  });
  q('stop').addEventListener('click',()=>stop(true));
  q('download').addEventListener('click',()=>{if(sound){download(encodeWav(sound),'audio/wav','ast-'+sound.recipe.preset+'-'+sound.recipe.seed+'.wav');statusTo('downloaded','Đã xuất WAV mono 16-bit.');}});
  q('sendUnity').addEventListener('click',()=>{
    if(!sound)return;
    try{
      const wav=encodeWav(sound);
      if(wav.byteLength>2*1024*1024)throw new RangeError('Âm thanh quá lớn để chuyển trực tiếp.');
      let binary='';
      for(let i=0;i<wav.length;i+=8192)binary+=String.fromCharCode(...wav.subarray(i,i+8192));
      sessionStorage.setItem('ast.unity.wav/1',btoa(binary));
      location.assign('./unity.html');
    }catch(error){statusTo('error','Không chuyển trực tiếp được. Hãy tải WAV rồi mở thủ công trong Unity Bridge.');}
  });
  q('saveRecipe').addEventListener('click',()=>{if(sound){download(JSON.stringify(sound.recipe,null,2)+'\n','application/json','ast-'+sound.recipe.preset+'-'+sound.recipe.seed+'.sfx.json');statusTo('downloaded','Đã lưu công thức SFX.');}});
  q('loadRecipe').addEventListener('change',async event=>{
    const file=event.target.files?.[0];event.target.value='';if(!file)return;
    try{if(file.size>4096)throw new Error('Tệp công thức SFX vượt 4 KB.');
      setFields(normalizeRecipe(JSON.parse(await file.text())));update();statusTo('ready','Đã mở công thức SFX.');
    }catch(error){statusTo('error',error.message);}
  });
  new ResizeObserver(draw).observe(canvas);window.addEventListener('pagehide',()=>stop(false,true));update();
}
if(typeof document!=='undefined'&&document.getElementById('sfx-root'))init();
