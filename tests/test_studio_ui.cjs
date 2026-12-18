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
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
