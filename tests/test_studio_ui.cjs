'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const node = () => ({
  value: '', files: [], dataset: {},
  addEventListener() {}, append(...children) { this.textContent = (this.textContent || '') + children.filter(x => typeof x === 'string').join(''); }, focus() {}, setAttribute() {},
  replaceChildren(...children) {this.children = children;},
  showModal() {this.open = true;},
  close() {this.open = false;},
});
const elements = new Map();
const element = id => {
  if (!elements.has(id)) elements.set(id, node());

  return elements.get(id);
};
const network = [];
const context = vm.createContext({
  document: {getElementById: element, createElement: node, documentElement: {}, querySelectorAll: () => []},
  Option: function(value, label) {this.value = value; this.label = label;},
  btoa: value => Buffer.from(value, 'latin1').toString('base64'),
  fetch: (endpoint, options) => {
    if (endpoint === 'api/locale') return new Promise(() => {}); // Skip unrelated startup.
    if (endpoint === 'api/toolbox') return Promise.resolve({json: async () => ({})});
    return new Promise(resolve => network.push({
      endpoint, request: JSON.parse(options.body), complete: data => resolve({ok: true, json: async () => data}),
    }));
  },
});
const source = fs.readFileSync(path.join(__dirname, '..', 'ui', 'app.js'), 'utf8');
vm.runInContext(source, context, {filename: 'ui/app.js'});

(async () => {
  element('workflow').value = 'WF-IMAGE';
  const sample = vm.runInContext("run('sample')", context);
  assert.equal(element('workflow').disabled, true);
  assert.equal(element('input').disabled, true);
  assert.equal(element('symbol-query').disabled, true);
  assert.equal(network[0].request.workflow, 'WF-IMAGE');

  // A programmatic selection change must not attach the old receipt to it.
  element('workflow').value = 'WF-GAMEPLAY';
  element('workflow').onchange();
  network.shift().complete({state: 'DONE', job_id: 'STALE'});
  await sample;
  assert.equal(element('workflow').disabled, false);
  assert.equal(element('receipt').hidden, true);
  assert.equal(element('jobid').textContent, '');

  element('input').files = [{
    name: 'code.cs', size: 6, arrayBuffer: async () => Uint8Array.from(Buffer.from('int i;')).buffer,
  }];
  element('symbol-query').value = 'i';
  const inspection = vm.runInContext("run('inspect')", context);
  element('symbol-query').value = 'j';
  await new Promise(setImmediate);
  const request = network.shift();
  assert.ok(request, "Inspection should reach the API");
  assert.equal(request.endpoint, 'api/inspect');
  assert.equal(request.request.query, 'i');
  request.complete({state: 'DONE', job_id: 'CURRENT'});
  await inspection;
  assert.equal(element('receipt').hidden, false);
  assert.equal(element('receipt').href, 'api/receipt/CURRENT');

  const manual = {category: 'program', role: {vi: ''}, state: 'MISSING'};
  context.catalogFixture = {
    rows: [
      {...manual, id: 'node', name: 'Node.js', mode: 'AUTO_INSTALLABLE', workflows: ['WF-GLB']},
      {...manual, id: 'rg', name: 'Ripgrep', mode: 'AUTO_INSTALLABLE', workflows: ['WF-GAMEPLAY']},
      {...manual, id: 'blender', name: 'Blender', mode: 'MANUAL', workflows: ['WF-ENVIRONMENT']},
      {...manual, id: 'python', name: 'Python', mode: 'RUNTIME', workflows: ['WF-GLB']},
    ],
    workflows: [
      {id: 'WF-GLB', active: true, tools: ['node', 'python'], skills: []},
      {id: 'WF-GAMEPLAY', active: false, tools: ['rg'], skills: []},
      {id: 'WF-ENVIRONMENT', active: false, tools: ['blender'], skills: []},
    ],
    auto_install_supported: true,
  };
  context.localeFixture = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'registry', 'locales.json'), 'utf8'));
  vm.runInContext('catalog=catalogFixture; maps=localeFixture; paintCatalog()', context);
  assert.deepEqual(vm.runInContext('JSON.stringify(requiredTools().map(r=>r.id))', context), '["node"]');

  // The primary action considers all active workflows, even when viewing a reference category.
  context.catalogFixture.workflows[1].active = true;
  element('tool-scope').value = 'WF-ENVIRONMENT';
  vm.runInContext('paintCatalog()', context);
  assert.equal(element('review-required-tools').disabled, false);

  const plan = element('review-required-tools').onclick();
  const offer = network.shift();
  assert.equal(offer.endpoint, 'api/toolbox-offer');
  assert.deepEqual(offer.request, {tools: ['node', 'rg']});
  offer.complete({state: 'CONSENT_REQUIRED', nonce: 'one-reviewed-plan', items: [
    {tool: 'node', version: '26.15.0', bytes: 99895112, sha256: '1'.repeat(64), url: 'https://nodejs.org/fixture.exe'},
    {tool: 'rg', version: '15.2.0', bytes: 1789611, sha256: '2'.repeat(64), url: 'https://github.com/fixture.zip'},
  ]});
  await plan;
  assert.equal(element('toolbox-dialog').open, true);
  assert.equal(network.length, 0, 'Review must not begin the download');
  assert.match(element('toolbox-offer-items').children[0].textContent, /Node\.js.*99895112.*https:\/\/nodejs\.org\/fixture.exe/);
  assert.match(element('toolbox-offer-items').children[1].textContent, /Ripgrep.*1789611.*https:\/\/github\.com\/fixture.zip/);

  const approved = element('toolbox-confirm').onclick();
  await element('toolbox-confirm').onclick(); // A second click must not resend consent.
  assert.equal(network.length, 1);
  const consent = network.shift();
  assert.equal(consent.endpoint, 'api/toolbox-confirm');
  assert.deepEqual(consent.request, {nonce: 'one-reviewed-plan', consent: true});
  consent.complete({state: 'ALREADY_READY'});
  await approved;
  assert.equal(element('toolbox-dialog').open, false);
  const readyLabel = 'toolbox.result.ALREADY_READY';
  for (const locale of ['vi', 'en', 'zh-Hans']) assert.ok(context.localeFixture[locale][readyLabel]);
  assert.equal(element('toolbox-status').textContent, context.localeFixture.vi[readyLabel]);

  vm.runInContext("batchResult={state:'PARTIAL',tools:[{tool:'node',state:'FAILED',reason:'DOWNLOAD_SHA_MISMATCH'},{tool:'rg',state:'READY'}],self_tests:{'WF-GAMEPLAY':{state:'DONE'}}}; paintCatalog()", context);
  assert.ok(element('toolbox-status').textContent.startsWith(context.localeFixture.vi['toolbox.result.PARTIAL']));
  assert.match(element('toolbox-status').textContent, /DOWNLOAD_SHA_MISMATCH/);
  assert.match(element('toolbox-status').textContent, /WF-GAMEPLAY: DONE/);

  context.catalogFixture.rows[0].state = context.catalogFixture.rows[1].state = 'READY';
  vm.runInContext('paintCatalog()', context);
  assert.equal(element('review-required-tools').disabled, true);
  await element('review-required-tools').onclick();
  assert.equal(network.length, 0);

  context.catalogFixture.rows[0].state = 'MISSING';
  context.catalogFixture.auto_install_supported = false;
  vm.runInContext('paintCatalog()', context);
  assert.equal(element('review-required-tools').disabled, true);
  await element('review-required-tools').onclick();
  assert.equal(network.length, 0);

  // Single-click path: full immutable plan visible without creating grants or
  // downloading. One click (double-click suppressed) signs exactly those terms.
  const pins = [
   {tool:'node',version:'26.15.0',url:'https://nodejs.org/fixture.exe',bytes:99895112,sha256:'1'.repeat(64),scope:'per-user',architecture:'windows-x64',checksum_source:'https://nodejs.org/sums'},
   {tool:'rg',version:'15.2.0',url:'https://github.com/fixture.zip',bytes:1789611,sha256:'2'.repeat(64),scope:'per-user',architecture:'windows-x64',checksum_source:'https://api.github.com/fixture'}];
  context.catalogFixture.required_downloads=pins;
  context.catalogFixture.auto_install_supported=true;
  context.catalogFixture.rows[1].state='MISSING';
  vm.runInContext('catalogFresh=true; paintCatalog()',context);
  assert.equal(network.length,0); assert.equal(element('approve-all-required').disabled,false);
  assert.equal(element('required-package-details').children.length,2);
  assert.match(element('required-package-details').children[0].textContent,/Node.js.*99895112.*https:/);
  assert.match(element('required-package-total').textContent,/101684723/);
  const once=element('approve-all-required').onclick(); await element('approve-all-required').onclick();
  assert.equal(network.length,1); const signed=network.shift();
  assert.equal(signed.endpoint,'api/toolbox-offer'); assert.deepEqual(signed.request,{tools:['node','rg']});
  signed.complete({state:'CONSENT_REQUIRED',nonce:'signed',items:pins});await new Promise(setImmediate);
  assert.equal(network.length,1); const runOnce=network.shift();assert.equal(runOnce.endpoint,'api/toolbox-confirm');
  assert.deepEqual(runOnce.request,{nonce:'signed',consent:true});runOnce.complete({state:'INSTALLED'});await once;
  for(const field of ['version','url','sha256','bytes','scope','architecture','checksum_source']){
   vm.runInContext('catalogFresh=true;paintCatalog()',context);
   const runMismatch=element('approve-all-required').onclick();
   network.shift().complete({state:'CONSENT_REQUIRED',nonce:'stale',items:[{...pins[0],[field]:'changed'},pins[1]]});
   await new Promise(setImmediate);assert.equal(network.length,1);
   const reject=network.shift();assert.equal(reject.endpoint,'api/toolbox-decline');
   reject.complete({state:'DECLINED'});await runMismatch;assert.equal(network.length,0);
  }
  vm.runInContext('catalogFresh=false;paintCatalog()',context);
  assert.equal(element('approve-all-required').disabled,true);
  await element('approve-all-required').onclick();assert.equal(network.length,0);

  // The dashboard uses actual readiness from the same catalog as Toolbox.
  context.catalogFixture.workflows = [
    {id:'WF-IMAGE',active:true,available:true,ready:true,tools:['python'],skills:[]},
    {id:'WF-GLB',active:true,available:true,ready:false,tools:['node'],skills:[]},
    {id:'WF-CHARACTER',active:true,available:false,ready:false,tools:['node'],skills:[]},
    {id:'WF-ANIMATION',active:false,available:false,ready:false,tools:[],skills:[]},
    {id:'WF-GAMEPLAY',active:true,available:true,ready:true,tools:['rg'],skills:[]},
  ];
  vm.runInContext('catalogChecked=true; catalogFresh=true; paint()', context);
  assert.equal(vm.runInContext('dashboardCards.size', context),5);
  const card = id => vm.runInContext('dashboardCards.get('+JSON.stringify(id)+')', context);
  assert.equal(card('WF-IMAGE').card.dataset.state,'verified');
  assert.equal(card('WF-GLB').card.dataset.state,'available');
  assert.equal(card('WF-CHARACTER').card.dataset.state,'tools-missing');
  assert.equal(card('WF-ANIMATION').card.dataset.state,'inactive');
  assert.equal(card('WF-ANIMATION').open.disabled,true);
  assert.match(element('dashboard-summary').textContent,/^4 quy trình .*3 đủ công cụ .*2 đã qua/);
  assert.equal(element('map3d-card').hidden,true);
  vm.runInContext('map3dPreview=true; paintDashboard()', context);
  assert.equal(element('map3d-card').hidden,false);
  assert.match(card('WF-GAMEPLAY').desc.textContent,/không.*chạy trò chơi/);

  element('input').value='old-file';
  card('WF-GLB').open.onclick();
  assert.equal(element('workflow').value,'WF-GLB');
  assert.equal(element('input').accept,'.glb');
  assert.equal(element('input').value,'');
  assert.equal(element('query-wrap').hidden,true);
  assert.equal(card('WF-GLB').card.dataset.selected,'true');
  assert.equal(card('WF-GAMEPLAY').card.dataset.selected,'false');
  assert.equal(network.length,0,'Choosing a card must not run a job or install tools');

  vm.runInContext('pending=true; paint()', context);
  assert.equal(card('WF-GAMEPLAY').open.disabled,true);
  card('WF-GAMEPLAY').open.onclick(); // A raced/programmatic click cannot change selection.
  assert.equal(element('workflow').value,'WF-GLB');
  vm.runInContext("pending=false; lang='en'; paint()", context);
  assert.match(card('WF-GAMEPLAY').desc.textContent,/run the game/);
  vm.runInContext("lang='zh-Hans'; paint()", context);
  assert.equal(card('WF-GLB').open.textContent,'打开工作流');
  vm.runInContext('catalogFresh=false; paintDashboard()', context);
  assert.equal(card('WF-IMAGE').card.dataset.state,'unavailable','Old readiness is not used after a refresh error');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
