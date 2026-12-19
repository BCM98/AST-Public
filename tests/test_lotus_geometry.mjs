import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import * as THREE from '../vendor/three/build/three.module.js';
import { createBridge } from '../ui/map3d/quality-bridge.mjs';
import { createLand, terrainHeight } from '../ui/map3d/quality-land.mjs';
import { createFoliage } from '../ui/map3d/quality-foliage.mjs';
import { createWorld512, sampleWorldHeight, WORLD512_EXTENT, WORLD512_DESTINATIONS } from '../ui/map3d/quality-world512.mjs';

function inspect(root, textures=false) {
  let meshes=0, triangles=0, instances=0;
  const hash=createHash('sha256'), buffer=a=>hash.update(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  const assertFinite=(array,name)=>assert(array.every(Number.isFinite),name);
  root.updateMatrixWorld(true);
  root.traverse(obj=>{
    if(!obj.isMesh)return;
    meshes++;
    const g=obj.geometry,verts=g.getAttribute('position');
    assert(verts?.count>2,obj.name);
    assertFinite(obj.matrixWorld.elements,obj.name+' matrix');
    for(const [key,attr] of Object.entries(g.attributes)){
      assertFinite(attr.array,obj.name+' '+key);
      buffer(attr.array);
    }
    const elements=g.index?.count??verts.count,n=obj.isInstancedMesh?obj.count:1;
    assert.equal(elements%3,0,obj.name+' triangle elements');
    assert(Number.isInteger(n)&&n>0,obj.name+' instance count');
    if(g.index){assert(g.index.array.every(i=>i>=0&&i<verts.count),obj.name+' indices in range');buffer(g.index.array);}
    if(obj.isInstancedMesh){
      instances+=n;
      assertFinite(obj.instanceMatrix.array,obj.name+' instances');buffer(obj.instanceMatrix.array);
      if(obj.instanceColor){assertFinite(obj.instanceColor.array,obj.name+' instance colors');buffer(obj.instanceColor.array);}
    }
    if(textures)for(const k of ['map','bumpMap','roughnessMap']){
      const data=obj.material[k]?.image?.data;if(data)buffer(data);
    }
    triangles+=elements*n/3;
    hash.update(JSON.stringify({n,matrix:obj.matrixWorld.elements}));
  });
  const bounds=new THREE.Box3().setFromObject(root);
  assertFinite(bounds.min.toArray(),'min world extents');assertFinite(bounds.max.toArray(),'max world extents');
  assert(!bounds.isEmpty(),'nontrivial world extents');
  return {meshes,triangles,instances,sha256:hash.digest('hex')};
}
function cleanup(root){
  if(root.userData.dispose)return root.userData.dispose();
  const geo=new Set(),mats=new Set(),textures=new Set();
  root.traverse(node=>{
    if(node.isInstancedMesh)node.dispose();
    if(node.geometry)geo.add(node.geometry);
    for(const m of [].concat(node.material??[])){
      mats.add(m);for(const x of Object.values(m))if(x?.isTexture)textures.add(x);
    }
  });
  for(const x of [...geo,...mats,...textures])x.dispose();
}
function verify(name,make,budgets,textureHashes=false){
  const records={};
  for(const quality of ['low','high']){
    const first=make(quality,19),again=make(quality,19);
    try{
      const r=inspect(first,textureHashes),a=inspect(again,textureHashes);
      assert.equal(r.sha256,a.sha256,name+'/'+quality+': same seed + preset in same process');
      assert(r.meshes>=2&&r.meshes<=budgets.meshes,name+'/'+quality+' batched draw budget: '+r.meshes);
      assert(r.triangles>100&&r.triangles<=budgets[quality],name+'/'+quality+' geometry budget: '+r.triangles);
      records[quality]=r;
    }finally{cleanup(first);cleanup(again);}
  }
  const changed=make('high',56);
  try{assert.notEqual(inspect(changed,textureHashes).sha256,records.high.sha256,name+': seed actually alters generated data');}
  finally{cleanup(changed);}
  assert(records.low.triangles<records.high.triangles,name+': Low emits fewer triangle instances');
  return records;
}

test('cedar deck uses real walk-surface geometry; Low reduces detail',()=>{
  const records=verify('timber',(quality,seed)=>createBridge(THREE,{quality,seed}),{meshes:12,high:45_000,low:18_000},true);
  for(const quality of ['low','high']){
    const bridge=createBridge(THREE,{quality,seed:19});bridge.updateMatrixWorld(true);
    const material=bridge.children.find(o=>o.material.name.includes('cedar plank'))?.material;
    assert(material?.map?.image?.data?.length>0,'local cedar albedo');
    assert.equal(!!material.bumpMap,quality==='high','Low does not use bump texture');
    assert.equal(!!material.roughnessMap,quality==='high','Low does not use roughness texture');
    assert.equal(bridge.userData.independentPhysics,false,'raycast is not engine collision validation');
    assert.equal(bridge.userData.walkableDeck.min[1],.35);
    for(const x of [17.05,17.70,18.0,18.9])for(const z of [8.16,9.4,15.66,17.12,23.68,25.8]){
      const hits=new THREE.Raycaster(new THREE.Vector3(x,5,z),new THREE.Vector3(0,-1,0)).intersectObject(bridge,true);
      assert(hits.length&&Math.abs(hits[0].point.y-.35)<.006&&hits[0].object.material.name.includes('plank'),
        'clear ray at '+x+', '+z+' in '+quality+' hit '+hits[0]?.point.y);
    }
    cleanup(bridge);
  }
  assert(records.high.triangles>=2000);
});

test('lotus shore has deterministic finite terrain/scatter and separate presets',()=>{
  for(const x of [-4,8,18,28,40])for(const z of [1,8,16,25,31])
    assert(Number.isFinite(terrainHeight(x,z)),'terrain-height sample');
  const records=verify('shore',(quality,seed)=>createLand(THREE,{quality,seed}),{meshes:28,high:480_000,low:155_000});
  assert(records.high.instances>=250&&records.low.instances>0);
});

test('representative pine and blossom grove validates finite instance data and coarse budgets',()=>{
  const trees=[[5,4,'cherry',7],[28,4,'pine',8]].map(([x,z,type,height])=>({type,x,z,y:terrainHeight(x,z),height}));
  const records=verify('grove',(quality,seed)=>createFoliage(THREE,{quality,seed,trees}),{meshes:9,high:36_000,low:12_000});
  assert(records.high.instances>=300&&records.low.instances>0);
});

test('World512 uses a real 512 m terrain mesh, joins the current lake, and preserves repeatability',()=>{
  const opts={seed:19,terrainHeight};
  const outer=createWorld512(THREE,{...opts,quality:'high'});
  const again=createWorld512(THREE,{...opts,quality:'high'});
  const low=createWorld512(THREE,{...opts,quality:'low'});
  const different=createWorld512(THREE,{...opts,seed:20,quality:'high'});
  try {
    const measured=inspect(outer);
    assert.equal(measured.sha256,inspect(again).sha256,'same options on one runtime');
    assert.notEqual(measured.sha256,inspect(different).sha256,'changed seed alters terrain/props');
    assert(inspect(low).triangles<measured.triangles&&measured.triangles<150_000,'outer terrain and prop budgets, single pass');
    const terrain=outer.children[0],bounds=new THREE.Box3().setFromObject(terrain);
    assert.deepEqual([bounds.min.x,bounds.max.x,bounds.min.z,bounds.max.z],[-240,272,-240,272]);
    assert.equal(WORLD512_EXTENT.cols*WORLD512_EXTENT.cellSize,512);
    assert.equal(WORLD512_EXTENT.rows*WORLD512_EXTENT.cellSize,512);
    assert(outer.userData.terrainChunks>=200&&outer.userData.terrainChunks<=256);
    for(const [x,z] of [[-46,0],[81,0],[0,-42],[0,59]])
      assert.equal(sampleWorldHeight(x,z,opts),terrainHeight(x,z),'existing terrain seam');
    const reportY=[];
    for(const [x,z] of [[20,-80],[-130,-132],[130,-113],[-134,147],[150,147],[270,-200],[-240,-240],[0,61],[84,57],[-98,95],[-35,-47],[272,272]]){
      const hits=new THREE.Raycaster(new THREE.Vector3(x,155,z),new THREE.Vector3(0,-1,0)).intersectObject(terrain,true);
      const actual=outer.userData.surface(x,z);
      assert(hits.length&&Math.abs(hits[0].point.y-actual)<.00005,'outer surface ray at '+x+', '+z);
      reportY.push(hits[0].point.y);
    }
    assert(Math.max(...reportY)-Math.min(...reportY)>10,'nonflat elevation');
    for(const [x,z] of [[0,0],[80,58],[-45,-41],[20,40]]){
      const hits=new THREE.Raycaster(new THREE.Vector3(x,155,z),new THREE.Vector3(0,-1,0)).intersectObject(terrain,true);
      assert.equal(hits.length,0,'do not cover local authored terrain');
    }
    assert.equal(Object.keys(WORLD512_DESTINATIONS).length,4);
    assert.equal(outer.userData.terrainPhysics,'NOT_RUN');
  }finally{[outer,again,low,different].forEach(cleanup);}
});
