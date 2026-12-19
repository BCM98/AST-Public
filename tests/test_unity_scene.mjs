import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as T from '../vendor/three/build/three.module.js';
import {createLand,terrainHeight} from '../ui/map3d/quality-land.mjs';
import {createBridge} from '../ui/map3d/quality-bridge.mjs';
import {createWater} from '../ui/map3d/quality-water.mjs';
import {createWorld512} from '../ui/map3d/quality-world512.mjs';
import {makeUnityScene,supportY} from '../ui/map3d/quality-unity-scene.mjs';
const source=JSON.parse(readFileSync(new URL('../examples/map3d/lotus512.json',import.meta.url),'utf8'));
const cfg={seed:7401,quality:'high'};
const args={recipe:source,baseline:source,world:createWorld512(T,{...cfg,terrainHeight}),land:createLand(T,cfg),
 bridge:createBridge(T,cfg),water:createWater(T,{...cfg,terrainHeight,plants:false}),profile:cfg};
test('actual AST 512 terrain, timber, props and water retain real surface samples',async()=>{
 const {manifest,scene,files,zip}=await makeUnityScene(args);
 assert.deepEqual(files.map(o=>o.name),['manifest.json','scene.json']);
 assert.equal(manifest.sceneSha256,createHash('sha256').update(files[1].bytes).digest('hex'));
 assert(files[1].bytes.length<12*1024*1024); assert(zip().size>files[1].bytes.length);
 assert.equal(scene.layers.length,6);
 const byName=Object.fromEntries(scene.layers.map(o=>[o.name,o]));
 assert(byName.bridge.indices.length>12000);assert(byName.props.indices.length>=1000);
 assert.equal(supportY([byName['walkable-deck']],18,18),.35);
 assert.equal(supportY([byName['walkable-terrain']],12,18),null);
 assert.equal(supportY([byName['walkable-terrain']],-144,139),null);
 assert.equal(supportY([byName['walkable-deck']],12,18),null);
 assert.deepEqual(manifest.spawn.filter((_,i)=>i!==1),[-12,220]);
 assert.deepEqual(manifest.goal.filter((_,i)=>i!==1),[140,-172]);
 assert.equal(manifest.route.length,69);assert.equal(manifest.route[0].position[1],manifest.spawn[1]);
 for(const {positions,indices} of scene.layers){
  assert(positions.every(Number.isFinite));assert(indices.every(i=>Number.isInteger(i)&&i>=0&&i<positions.length/3));
 }
 console.log(JSON.stringify({bytes:files[1].bytes.length,layers:scene.layers.map(l=>[l.name,l.positions.length/3,l.indices.length/3]),spawn:manifest.spawn,goal:manifest.goal}));
 const second=await makeUnityScene(args);assert.equal(second.manifest.sceneSha256,manifest.sceneSha256);
});
test('blocking the real bridge produces a collider and preserves the modified grid',async()=>{
 const recipe={...source,grid:source.grid.slice()};
 recipe.grid[32]=recipe.grid[32].slice(0,32)+'#'+recipe.grid[32].slice(33);
 const v=await makeUnityScene({...args,recipe});
 assert.deepEqual(v.scene.recipe,recipe);assert.deepEqual(v.manifest.route,[]);
 const walls=v.scene.layers.find(o=>o.name==='walls');
 assert(walls.indices.length>=36);
 assert(supportY([walls],18,20)>1.8);
});
