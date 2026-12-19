// Advisory values for the reusable AST lotus preview, not an automatic beauty score.
const VALID_TIERS=new Set(['high','balanced','low']);
const CAMERAS=Object.freeze({
  shore:Object.freeze({name:'Bên hồ',eye:[11.8,2.52,26.03],target:[20.6,-.38,8.15],reason:'Ba lớp rõ: sen cận cảnh, cầu và tán hoa ở giữa, núi xa. Dùng làm ảnh giới thiệu.'}),
  bridge:Object.freeze({name:'Trên cầu',eye:[18.5,2.25,26.45],target:[17.7,2.15,7.2],reason:'Xem vân gỗ, lan can và đường vào. Nếu tối, nâng sáng vùng bóng chứ không tăng sáng toàn cảnh.'}),
  wide:Object.freeze({name:'Toàn cảnh',eye:[4,9.7,35.5],target:[16.6,1.4,11],reason:'Xem bố cục hồ và cả cây cầu; kiểm soát cành gần để tránh che điểm đến.'}),
  plan:Object.freeze({name:'Mặt bằng',eye:[18,62,16.01],target:[18,0,16],reason:'Để kiểm lưới và đường đi, không dùng để chấm chất lượng hình ảnh.'})
});
const finite=(v)=>typeof v==='number'&&Number.isFinite(v);
const plt=(v,dec=1)=>Number(v.toFixed(dec)).toString();
const triples=v=>v.map(x=>plt(x,2)).join(', ');
const band=(v,a,b)=>v>=a&&v<=b;
const fallback=(v,d)=>finite(v)?v:d;
const isTriple=v=>Array.isArray(v)&&v.length===3&&v.every(finite);
export function evaluateVisualSettings({quality='high',view='shore',metrics={},settings={}}={}){
  metrics??={};settings??={};
  const tier=VALID_TIERS.has(quality)?quality:'high',preset=Object.hasOwn(CAMERAS,view)?CAMERAS[view]:CAMERAS.shore;
  const fov=fallback(settings.verticalFov,50),exp=fallback(settings.exposure,1.06),fog=fallback(settings.fogDensity,.012),
    sun=fallback(settings.sunIntensity,2.55),hemi=fallback(settings.hemiIntensity,1.43),
    ripple=fallback(settings.rippleStrength,.68),speed=fallback(settings.waveSpeed,.65),reflect=fallback(settings.reflectionSize,512);
  const actual=isTriple(settings.cameraPosition)&&isTriple(settings.cameraTarget)&&settings.cameraPosition.some((v,i)=>v!==settings.cameraTarget[i]);
  const eye=actual?settings.cameraPosition:preset.eye,target=actual?settings.cameraTarget:preset.target;
  const d=eye.map((p,n)=>p-target[n]),down=Math.atan2(d[1],Math.hypot(d[0],d[2]))*180/Math.PI;
  const visible=m=>Math.round(Math.exp(-((fog*m)**2))*100);
  const out=[];
  const row=(label,action,detail)=>out.push({label,action,detail});
  row('Góc máy',preset.reason,(actual?'Góc hiện tại (mốc '+preset.name+')':'Góc mẫu '+preset.name)+' • FOV dọc '+plt(fov)+'° • '+(down<0?'ngẩng ':'cúi ')+plt(Math.abs(down))+'° • máy ('+triples(eye)+') → nhìn ('+triples(target)+'). '+(band(fov,45,55)?'45–55° là khoảng thử hợp lý cho góc mắt.':'Thử FOV 48–52° nếu tiền cảnh bị kéo méo; đây là gợi ý, không phải điểm.'));
  row('Ánh sáng',hemi>0&&sun/hemi>2.4?'Nếu thân cây chìm đen, thử tăng sáng lấp bóng nhẹ (hemi) trước khi tăng exposure.':'Giữ chi tiết trên mái, ván gỗ và tán; so cùng một góc trước và sau khi đổi.', 'ACES '+plt(exp,2)+' • nắng '+plt(sun,2)+' • lấp bóng '+plt(hemi,2)+' (đơn vị Three.js, không phải lux). Khoảng thử exposure 0,95–1,15 và nắng/lấp bóng 1,5–2,1.');
  row('Sương và chiều sâu',band(fog,.009,.014)?'Giữ tiền cảnh rõ và giảm tương phản ở từng lớp núi xa.':'Thử lại trong khoảng 0,009–0,014 nếu lẫn mặt nước gần hoặc núi xa quá rõ.', 'FogExp2 '+plt(fog,3)+' • truyền tương phản lý thuyết '+visible(20)+'% ở 20 m và '+visible(70)+'% ở 70 m.');
  row('Nước',ripple>1?'Nếu phản chiếu bị vỡ gắt, thử giảm gợn về 0,55–0,8 trước.':'So phản chiếu cầu/cây ở góc thấp và đáy nông sát bờ; tránh để nước giống một tấm gương phẳng.', 'Tốc độ '+plt(speed,2)+' • gợn '+plt(ripple,2)+' • '+(tier==='high'?'phản chiếu hình học '+reflect+'² (High)':tier==='balanced'?'màu trời xấp xỉ (Balanced)':'vật liệu nước đơn giản (Low)')+'.');
  if(finite(metrics.nearBlackPercent)||finite(metrics.nearWhitePercent)||finite(metrics.pinkUpperPercent)){
    const checks=[];
    if(finite(metrics.nearBlackPercent))checks.push('gần đen '+plt(metrics.nearBlackPercent,2)+'% (luma <16/255)');
    if(finite(metrics.nearWhitePercent))checks.push('gần trắng '+plt(metrics.nearWhitePercent,2)+'% (cả ba RGB >245)');
    if(finite(metrics.pinkUpperPercent))checks.push('hồng '+plt(metrics.pinkUpperPercent,1)+'% trong 55% vùng trên (mặt nạ màu)');
    row('Đo trên ảnh',metrics.nearBlackPercent>2?'Xem lại vật liệu trong vùng bóng nếu chi tiết cầu/cây bị mất.':'Chỉ so khi cùng góc, cùng kích thước ảnh và cùng cấu hình; không quy thành điểm đẹp.',checks.join(' • ')+'.');
  }
  if(finite(metrics.frameMs)||finite(metrics.drawCalls)||finite(metrics.triangles)){
    const counts=[];
    if(finite(metrics.frameMs))counts.push(plt(metrics.frameMs,1)+' ms/khung');
    if(finite(metrics.drawCalls))counts.push(Math.round(metrics.drawCalls).toLocaleString('vi')+' lượt vẽ');
    if(finite(metrics.triangles))counts.push(Math.round(metrics.triangles).toLocaleString('vi')+' tam giác');
    row('Chi phí hiển thị',finite(metrics.frameMs)&&metrics.frameMs>33.3?'Thử Balanced trước: loại lần render phản chiếu thật rồi đo lại trên máy đích.':'Đo riêng High và Balanced cùng góc trên GPU đích; 16,7 ms ≈ 60 FPS và 33,3 ms ≈ 30 FPS chỉ là ngân sách.',counts.join(' • ')+'. Không suy rộng sang GPU khác.');
  }
  return out;
}
