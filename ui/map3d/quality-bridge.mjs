/** Original offline timber bridge. Y-up, +Z long axis, dimensions in metres. */
export function createBridge(T, options = {}) {
  const seed = (options.seed ?? 1) >>> 0, low = options.quality === 'low';
  const x0 = options.x ?? 18, z0 = options.zStart ?? 7.8, z1 = options.zEnd ?? 26.2;
  const width = options.width ?? 3, deckY = options.deckY ?? .35, L = z1-z0;
  if (![x0,z0,z1,width,deckY].every(Number.isFinite) || L < 2 || L > 128 || width < 1.1 || width > 12) throw Error('Bridge bounds');
  let s=seed||1; const rand=() => {s=(Math.imul(s,1664525)+1013904223)>>>0; return s/4294967296;};
  const group=new T.Group(); group.name='AST_CarvedTimberBridge'; group.position.set(x0,deckY,z0);
  const repeat=2*Math.PI, w=low?128:512, h=low?64:192;
  const texels=new Uint8Array(w*h*4), relief=new Uint8Array(texels.length), finish=new Uint8Array(texels.length);
  const phase=rand()*repeat, grainSeed=(seed^0x491278ae)>>>0;
  const lerp=(a,b,t)=>a+(b-a)*t, wrap=(a,p)=>((a%p)+p)%p;
  function hash(i,j){
    let v=(grainSeed^Math.imul(i+7,0x85ebca6b)^Math.imul(j+13,0xc2b2ae35))>>>0;
    v=Math.imul(v^(v>>>16),0x7feb352d);v=Math.imul(v^(v>>>15),0x846ca68b);
    return ((v^(v>>>16))>>>0)/4294967296;
  }
  function noise(u,v,n,m,level=0){
    const x=u*n,y=v*m,i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;
    const ex=a*a*(3-2*a),ey=b*b*(3-2*b);
    const val=(dx,dy)=>hash(wrap(i+dx,n)+level*257,wrap(j+dy,m)+level*521);
    return lerp(lerp(val(0,0),val(1,0),ex),lerp(val(0,1),val(1,1),ex),ey);
  }
  const knotAt=[[.31,.27],[.73,.72]], knotSizes=[1,.72];
  for(let j=0;j<h;j++) for(let i=0;i<w;i++){
    const u=i/w,v=j/h;
    const macro=noise(u,v,5,9,1), knots=noise(u,v,11,8,2);
    let wav=(noise(u,v,6,5,3)-.5)*.054+.008*Math.sin(repeat*(2*u+v)+phase);
    let knot=0;
    for(let kn=0;kn<knotAt.length;kn++){
      const [kx,ky]=knotAt[kn],dx=u-kx,dy=v-ky,scale=knotSizes[kn];
      const r=Math.hypot(dx*3.4,dy*8.6)/scale, swell=Math.pow(Math.max(0,1-r),2);
      wav+=Math.sign(dy)*swell*.031; knot+=swell*(.5+.5*Math.sin(r*79+knots*2));
    }
    const fibre=noise(u,v+wav,9,115,4), dry=noise(u,v+wav,28,173,5);
    const narrow=Math.pow(Math.max(0,1-Math.abs(Math.sin((v+wav)*repeat*43+macro*.7))),14);
    const pore=narrow*(.18+.82*Math.pow(noise(u,v,20,61,6),2));
    const crack=Math.max(0,noiseless(u,v,macro)-.82)*2.5;
    const val=229+(macro-.5)*29+(fibre-.5)*21+(dry-.5)*14-46*pore-52*knot-36*crack;
    const k=4*(j*w+i),g=Math.max(0,Math.min(255,Math.round(val)));
    texels.set([g,Math.round(g*(.982-.027*macro)),Math.round(g*(.961-.06*macro)),255],k);
    const p=Math.max(0,Math.min(255,Math.round(153+(fibre-.5)*43+(dry-.5)*20-49*pore-51*knot)));
    relief.set([p,p,p,255],k);
    const r=Math.min(255,Math.round(194+(macro-.5)*38+(dry-.5)*24+22*knot+15*crack));
    finish.set([r,r,r,255],k);
  }
  function noiseless(u,v,n){return noise(u,v+n*.009,38,31,8)*noise(u,v,13,23,9);}
  function texture(arr,srgb) {
    const t=new T.DataTexture(arr,w,h,T.RGBAFormat);
    t.name=srgb?'AST cedar grain albedo':'AST cedar grain relief';
    t.wrapS=t.wrapT=T.RepeatWrapping; t.magFilter=T.LinearFilter;
    t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=4;
    if(srgb)t.colorSpace=T.SRGBColorSpace; t.needsUpdate=true;return t;
  }
  const woodTex=texture(texels,true), reliefTex=low?null:texture(relief,false), roughTex=low?null:texture(finish,false);
  if(roughTex)roughTex.name='AST cedar micro roughness';
  const mat=(name,color,roughness,metalness=0,wood=false)=>{
    const m=new T.MeshStandardMaterial({ color,roughness,metalness,vertexColors:true,
      ...(wood?{map:woodTex,...(reliefTex?{bumpMap:reliefTex,bumpScale:.012,roughnessMap:roughTex}:{})}:{}) });m.name=name;return m;
  };
  const materials={
    board:mat('Sun-worn cedar planks',0x927657,.97,0,true),
    rail:mat('Dark weathered cedar',0x4c382e,.84,0,true),
    trim:mat('Worn grain along rail edges',0x614639,.83,0,true),
    beam:mat('Deep umber stringers',0x4d3e36,.97,0,true),
    cap:mat('Charred post cap',0x342c24,.88,0,true),
    stone:mat('Patinated stone pier',0x686f66,.96),
    metal:mat('Blackened pin and iron',0x3e392d,.77,.40),
    brass:mat('Aged bronze nail heads',0x73634a,.72,.50),
    lamp:mat('Washi lantern faces',0xffe3a3,.83)
  };
  materials.lamp.emissive=new T.Color(0xffc483); materials.lamp.emissiveIntensity=.27;
  const b=new Map(); const boxProto=new T.BoxGeometry(1,1,1);
  const cyl=(rt,rb,n)=>new T.CylinderGeometry(rt,rb,1,n,1,false,n===4?Math.PI/4:0);
  const pent=cyl(.5,.5,8), tip=cyl(.12,.5,6), roof=cyl(.13,.67,4), stele=cyl(.65,.50,4);
  // Chamfers in metres, not a percentage of member length: beams and planks keep fine edge highlights.
  const bevels=new Map();
  function beveled(dims,r){
    r=Math.min(r,...dims.map(d=>d*.18));
    const key=dims.join('/')+'/'+r;if(bevels.has(key))return bevels.get(key);
    const half=dims.map(d=>d*.5), inset=half.map(d=>d-r);
    const ps=[],ns=[],idx=[];
    function put(poly,n){
      const u=poly[1].map((v,i)=>v-poly[0][i]),v=poly[2].map((v,i)=>v-poly[0][i]);
      if((u[1]*v[2]-u[2]*v[1])*n[0]+(u[2]*v[0]-u[0]*v[2])*n[1]+(u[0]*v[1]-u[1]*v[0])*n[2]<0)poly.reverse();
      const M=Math.hypot(...n), base=ps.length/3;
      for(const point of poly){ps.push(...point.map((v,i)=>v/dims[i]));ns.push(...n.map((v,i)=>v/M*dims[i]));}
      for(let i=1;i<poly.length-1;i++)idx.push(base,base+i,base+i+1);
    }
    const S=[-1,1], face=[[1,1],[-1,1],[-1,-1],[1,-1]];
    for(let i=0;i<3;i++){
      const j=(i+1)%3,k=(i+2)%3;
      for(const a of S){
        const n=[0,0,0];n[i]=a;
        put(face.map(([b,c])=>{const p=[0,0,0];p[i]=a*half[i];p[j]=b*inset[j];p[k]=c*inset[k];return p;}),n);
      }
      for(const a of S)for(const b of S){
        const n=[0,0,0];n[i]=a;n[j]=b;
        put(face.map(([c,e])=>{const p=[0,0,0];p[i]=a*(c===1?half[i]:inset[i]);p[j]=b*(c===1?inset[j]:half[j]);p[k]=e*inset[k];return p;}),n);
      }
    }
    for(const a of S)for(const b of S)for(const c of S){
      const n=[a,b,c];put([0,1,2].map(k=>n.map((v,i)=>v*(k===i?half[i]:inset[i]))),n);
    }
    const g=new T.BufferGeometry();g.userData.projectWood=true;g.setAttribute('position',new T.Float32BufferAttribute(ps,3));g.setAttribute('normal',new T.Float32BufferAttribute(ns,3));g.setIndex(idx);bevels.set(key,g);return g;
  }
  const v=new T.Vector3(),normal=new T.Vector3(), m4=new T.Matrix4(), n3=new T.Matrix3(), vscale=new T.Vector3(), pos=new T.Vector3();
  const qid=new T.Quaternion(),up=new T.Vector3(0,1,0);
  function stamp(proto, key, X,Y,Z, sx,sy,sz,rotation=qid, tint=.95){
    if(!b.has(key))b.set(key,{p:[],n:[],uv:[],col:[],idx:[]});
    const dst=b.get(key),before=dst.p.length/3,pa=proto.attributes.position,na=proto.attributes.normal,uv=proto.attributes.uv;
    const dims=[sx,sy,sz],off=rand()*2.1, off2=rand();
    m4.compose(pos.set(X,Y,Z),rotation,vscale.set(sx,sy,sz)); n3.getNormalMatrix(m4);
    for(let i=0;i<pa.count;i++){
      v.fromBufferAttribute(pa,i).applyMatrix4(m4);dst.p.push(v.x,v.y,v.z);
      normal.fromBufferAttribute(na,i);const aligned=[normal.x/sx,normal.y/sy,normal.z/sz];const a=proto.userData.projectWood?aligned:[normal.x,normal.y,normal.z],p=[pa.getX(i),pa.getY(i),pa.getZ(i)];
      normal.applyMatrix3(n3).normalize();dst.n.push(normal.x,normal.y,normal.z);
      if(proto===boxProto||proto.userData.projectWood){
        const axis=[0,1,2].sort((x,y)=>Math.abs(a[y])-Math.abs(a[x]))[0];
        const tangents=[0,1,2].filter(k=>k!==axis).sort((x,y)=>dims[y]-dims[x]);
        const [i1,i2]=tangents;dst.uv.push(p[i1]*dims[i1]/4.2+off,p[i2]*dims[i2]/.32+off2);
      }else dst.uv.push(uv.getX(i)+off,uv.getY(i)+off2);
      const edges=proto.userData.projectWood&&a.filter(x=>Math.abs(x)>.19).length>1;
      const shade=edges?(key==='board'?1.024:1.065):1;
      const seamShade=key==='rail'&&Math.abs(a[1])>.95&&p[1]<0?.84:key==='board'&&Math.abs(a[1])<.65?.79:1;
      dst.col.push(tint*shade*seamShade, tint*shade*seamShade*.998,tint*shade*seamShade*.982);
    }
    for(const i of proto.index.array) dst.idx.push(before+i);
  }
  const timber=(key,x,y,z,sx,sy,sz,tint,edge)=>stamp(edge&&!low?beveled([sx,sy,sz],edge):boxProto,key,x,y,z,sx,sy,sz,qid,tint??(.88+.13*rand()));
  const pole=(x,y,z,sx,sy,sz)=>timber('rail',x,y,z,sx,sy,sz,undefined,.009);
  function bar(key,A,B,thx,thz){
    const vec=new T.Vector3().fromArray(B).sub(new T.Vector3().fromArray(A));
    const len=vec.length(), mid=A.map((v,i)=>(v+B[i])*.5);
    stamp(boxProto,key,...mid,thx,len,thz,new T.Quaternion().setFromUnitVectors(up,vec.normalize()),.87+.12*rand());
  }
  // Tight real seams with chamfered shoulders. Some courses include an offset end joint.
  const planks=Math.ceil(L/.234), span=L/planks, woodWidth=width+.07;
  for(let i=0;i<planks;i++){
    const z=(i+.5)*span, stain=.81+.17*rand(), seam=.007, dz=span-(.005+.003*rand());
    if(!low&&i%7===4){
      const split=(rand()-.5)*width*.68, l=split+woodWidth*.5, r=woodWidth*.5-split;
      timber('board',split-l/2-seam*.24,-.048,z,l-seam*.5,.096,dz,stain,.0035);
      timber('board',split+r/2+seam*.24,-.048,z,r-seam*.5,.096,dz,Math.min(1,stain+.042),.0035);
    }else timber('board',0,-.048,z,woodWidth,.096,dz,stain,!low&&i%2===0?.0035:0);
    if(!low&&i%3!==2)for(const x of [-width*.426,width*.426]){
      stamp(pent,'metal',x+(.012*rand()-.006),.0005,z,.012,.0026,.012);
    }
  }
  // Three longitudinal stringers, underhung span support and concrete ledges at shore.
  for(const x of [-width*.39,0,width*.39]) timber('beam',x,-.24,L/2,.19,.29,L,undefined,.007);
  for(const sign of [-1,1]){
    timber('beam',sign*width/2,-.14,L/2,.18,.26,L+.04,undefined,.007);
    timber('trim',sign*(width/2+.072),-.035,L/2,.037,.045,L+.022,.84,.004);
  }
  const bays=Math.max(3,Math.round(L/.99)), step=L/bays, supportEvery=Math.max(2,Math.round(bays/5));
  for(let i=0;i<=bays;i++){
    const z=i*step;
    if(i%supportEvery===0||i===bays){
      timber('beam',0,-.45,z,width+.18,.22,.18,undefined,.008);
      for(const sign of [-1,1]){
        const xp=sign*width*.382;
        timber('stone',xp,-1.31,z,.54,1.46,.59,.91,.020);
        timber('stone',xp,-.605,z,.61,.13,.65,.98,.012);
        timber('beam',xp,-.499,z,.38,.14,.42,.97,.006);
        if(i>0&&i<bays) for(const d of [-1,1]) bar('beam',[xp,-.64,z],[xp,-.21,z+d*.65],.105,.134);
      }
    }
    for(const sign of [-1,1]){
      const x=sign*width*.5,isEnd=i===0||i===bays,big=isEnd||i%3===0;
      const P=big?.155:.132, capScale=big?1:.87;
      pole(x,.540,z,P,1.085,P);
      timber('beam',x,.035,z,P+.052,.074,P+.045,.85,.006);
      timber('metal',x,.16,z,P+.012,.024,P+.010,.93);
      timber('cap',x,1.077,z,P+.047,.052,P+.041,.97,.005);
      // Low pagoda-like dark cap: shallow skirt, four shoulders and central knop.
      stamp(stele,'cap',x,1.128,z,.142*capScale,.058,.142*capScale);
      timber('cap',x,1.165,z,.134*capScale,.036,.134*capScale,.97,.004);
      if(!low) for(const [dx,dz] of [[0,-1],[-1,0],[1,0],[0,1]])
        stamp(tip,'cap',x+dx*.047*capScale,1.206,z+dz*.047*capScale,.047*capScale,.064,.047*capScale);
      stamp(tip,'cap',x,1.234,z,.060*capScale,.107,.060*capScale);
      if(!low&&big)stamp(pent,'brass',x,1.285,z,.021,.020,.021);
      if(isEnd){
        // Recessed warm pier-end lantern: restrained frame, roof, and dark metal base.
        const endz=z+(i===0?-.022:.022),level=1.42;
        for(const [dx,dz] of [[-.084,-.084],[.084,-.084],[-.084,.084],[.084,.084]])timber('metal',x+dx,level,endz+dz,.017,.224,.017);
        timber('lamp',x,level,endz,.161,.195,.161,.96);
        timber('metal',x,level-.119,endz,.211,.033,.211,.96,.004);
        timber('metal',x,level+.115,endz,.217,.027,.217,.97,.004);
        stamp(roof,'cap',x,level+.174,endz,.307,.086,.307);
        stamp(tip,'brass',x,level+.225,endz,.055,.071,.055);
      }
    }
  }
  for(const sign of [-1,1]){
    const x=sign*width/2;
    for(const [height,dx,dy,key] of [[.978,.159,.088,'rail'],[.908,.102,.043,'trim'],[.744,.104,.065,'rail'],[.285,.118,.084,'rail'],[.192,.080,.042,'trim']]){
      // Longer rails seat in the posts instead of passing through the exposed cap.
      timber(key,x,height,L/2,dx,dy,L+.061,undefined,.006);
    }
    for(let i=0;i<bays;i++){
      const z=(i+.5)*step, half=step/2-.068;
      // Thin corner brackets cribbed into the frame. Alternate a small inset cross,
      // leaving large open apertures and staying visually subordinate to each post.
      const top=.71, lowY=.331, mid=(lowY+top)/2, sz=.039;
      for(const d of [-1,1]){
        const zo=z+d*half, zi=z+d*(half*.48), zii=z+d*(half*.24);
        timber('rail',x,lowY+.071,zo,.057,.142,.060);
        timber('rail',x,top-.076,zo,.056,.147,.057);
        bar('trim',[x,top-.115,zo],[x,top-.192,zi],sz,sz);
        bar('trim',[x,lowY+.13,zo],[x,lowY+.216,zi],sz,sz);
        if(!low){
          bar('rail',[x,top-.192,zi],[x,top-.071,zii],.035,.035);
          bar('rail',[x,lowY+.216,zi],[x,lowY+.071,zii],.035,.035);
          if(i%3!==1)timber('beam',x,mid,zo,.049,.050,.048,.92);
        }
      }
      if(i%2===0){
        timber('rail',x,mid,z,.051,.222,.047,.95);
        timber('trim',x,mid,z,.045,.049,half*.86,.95);
      }else{
        for(const d of [-1,1])bar('rail',[x,mid-.083,z+d*half*.27],[x,mid+.083,z-d*half*.27],.035,.045);
      }
      if(!low&&i%3===0)stamp(pent,'brass',x+sign*.045,mid,z,.032,.027,.032,new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2),.64);
    }
  }
  for(const [key,B] of b){
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(B.p,3));
    geometry.setAttribute('normal',new T.Float32BufferAttribute(B.n,3));
    geometry.setAttribute('uv',new T.Float32BufferAttribute(B.uv,2));
    geometry.setAttribute('color',new T.Float32BufferAttribute(B.col,3));
    geometry.setIndex(B.idx);geometry.computeBoundingBox();geometry.computeBoundingSphere();
    const mesh=new T.Mesh(geometry,materials[key]);mesh.castShadow=key!=='lamp';mesh.receiveShadow=true;
    mesh.name='AST bridge / '+key;group.add(mesh);
  }
  for(const g of [boxProto,pent,tip,roof,stele,...bevels.values()])g.dispose();
  group.userData={feature:'ast.quality.timberBridge/2',seed,quality:options.quality??'high',walkableDeck:{min:[x0-width/2,deckY,z0],max:[x0+width/2,deckY,z1]},independentPhysics:false};
  group.userData.dispose=()=>{for(const m of group.children)m.geometry.dispose();for(const m of Object.values(materials))m.dispose();woodTex.dispose();reliefTex?.dispose();roughTex?.dispose();};
  return group;
}
