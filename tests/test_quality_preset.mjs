import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ART_SCHEMA,ART_STYLE,ART_ASSETS,validateArtPreset,captureArtPreset,planArtApplication} from '../ui/map3d/quality-preset.mjs';

const camera={view:'custom',position:[13.5,2.5,27.1],target:[13.1,1.9,6.5],fov:48};
const base=captureArtPreset({camera});
test('captured real settings round-trip; map and markers are not serialized',()=>{
 const profile={seed:7417,quality:'balanced',waveSpeed:.58,rippleStrength:.71,grid:['S.G']};
 const settings={density:1.24,fogDensity:.025,exposure:1.19,sunIntensity:2.8,hemiIntensity:1.06,reflectionStrength:.92};
 const captured=captureArtPreset({name:'  Bờ đào  ',profile,settings,camera});
 const fresh=validateArtPreset(JSON.parse(JSON.stringify(captured)));
 assert.equal(captured.schema,ART_SCHEMA);assert.equal(captured.style,ART_STYLE);
 assert.equal(captured.name,'Bờ đào');assert.deepEqual(captured.assets,ART_ASSETS);
 assert.deepEqual(fresh,captured);assert.notEqual(fresh,captured);
 assert.deepEqual(fresh.camera,camera);assert.notEqual(fresh.camera,camera);
 assert.deepEqual(fresh.lighting,{exposure:1.19,sunIntensity:2.8,hemiIntensity:1.06,fogDensity:.025});
 assert.deepEqual(fresh.water,{waveSpeed:.58,rippleStrength:.71,reflectionStrength:.92});
 assert.equal(fresh.density,1.24);
 assert.equal(fresh.seed,7417);assert.equal(fresh.quality,'balanced');
 assert.equal(captured.grid,undefined);assert.deepEqual(profile.grid,['S.G']);
});
test('clamps nothing and rejects out-of-range/invalid schema values',()=>{
 const edits=[
  o=>o.seed=-1,o=>o.seed=2.5,o=>o.seed=2147483648,o=>o.quality='ultra',
  o=>o.density=1.36,o=>o.lighting.exposure=Infinity,o=>o.lighting.sunIntensity=.2,
  o=>o.lighting.hemiIntensity=2.201,o=>o.lighting.fogDensity=.00039,
  o=>o.water.waveSpeed=NaN,o=>o.water.rippleStrength=2.1,o=>o.water.reflectionStrength=1.51,
  o=>o.camera.fov=100,o=>o.camera.position=[null,2,9],o=>o.camera.view='random',
  o=>o.camera.target=o.camera.position.slice(),o=>o.camera.position=[Infinity,0,0],
  o=>o.schema='ast.map3d/1',o=>o.style='hills',o=>o.assets.generator='remote',
  o=>o.assets.materialMode='other',o=>o.name='http://example.com/path',o=>o.name='x'.repeat(65)
 ];
 for(const edit of edits){const o=structuredClone(base);edit(o);assert.throws(()=>validateArtPreset(o),TypeError);}
});
test('rejects extra keys, prototype values, getters and partial vectors',()=>{
 const extra=structuredClone(base);extra.grid=['SG'];assert.throws(()=>validateArtPreset(extra),TypeError);
 const nested=structuredClone(base);nested.assets.url='https://example.com';assert.throws(()=>validateArtPreset(nested),TypeError);
 const inherited=Object.assign(Object.create({layout:['SG']}),base);assert.throws(()=>validateArtPreset(inherited),TypeError);
 const polluted=JSON.parse(JSON.stringify(base).replace('"seed":7401','"seed":7401,"__proto__":{"x":1}'));
 assert.throws(()=>validateArtPreset(polluted),TypeError);
 const getter=structuredClone(base);Object.defineProperty(getter.lighting,'exposure',{enumerable:true,get(){throw new Error('never execute getter');}});
 assert.throws(()=>validateArtPreset(getter),TypeError);
 const v=structuredClone(base);delete v.camera.target[1];assert.throws(()=>validateArtPreset(v),TypeError);
 const bogus=structuredClone(base);bogus.camera.position.extra=1;assert.throws(()=>validateArtPreset(bogus),TypeError);
});


test('512 m views allow far camera and fog while legacy custom stays bounded',()=>{
 const overview={view:'overview',position:[373,375,373],target:[16,1,16],fov:50};
 const saved=captureArtPreset({camera:overview,settings:{fogDensity:.00085}});
 assert.deepEqual(validateArtPreset(JSON.parse(JSON.stringify(saved))),saved);
 assert.equal(saved.lighting.fogDensity,.00085);
 assert.throws(()=>captureArtPreset({camera:{...overview,view:'custom'}}),TypeError);
 assert.throws(()=>captureArtPreset({camera:{...overview,position:[1601,0,0]}}),TypeError);
 assert.throws(()=>captureArtPreset({camera:{...overview,position:[1301,0,0],target:[0,0,0]}}),TypeError);
 for(const view of ['world-plan','world-custom','lookout','pass','wetland','terrace'])
   assert.equal(captureArtPreset({camera:{...overview,view}}).camera.view,view);
});

test('512-only camera profiles transfer their look to a smaller map without replacing the saved camera',()=>{
 for(const view of ['overview','lookout','pass','wetland','terrace','world-plan','world-custom']){
  const raw=captureArtPreset({profile:{quality:'low',seed:0},settings:{density:.55,fogDensity:.00085},camera:{view,position:[370,373,370],target:[16,1,16],fov:50}});
  const imported=JSON.parse(JSON.stringify(raw));
  const small=planArtApplication(imported,{world512:false});
  assert.equal(small.cameraAction,'keep-incompatible');assert.deepEqual(small.preset,raw);
  assert.equal(planArtApplication(imported,{world512:true}).cameraAction,'apply');
  assert.deepEqual(imported,raw);
 }
});
test('camera retention is opt-in for shared views and does not bypass full validation',()=>{
 for(const world512 of [false,true]){
  assert.equal(planArtApplication(base,{world512}).cameraAction,'apply');
  assert.equal(planArtApplication(base,{world512,keepCamera:true}).cameraAction,'keep-choice');
  assert.throws(()=>planArtApplication({...base,grid:['SG']},{world512,keepCamera:true}));
  assert.throws(()=>planArtApplication({...base,camera:{...camera,fov:200}},{world512,keepCamera:true}));
 }
});
