'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const elements = new Map();
const element = id => {
  if (!elements.has(id)) elements.set(id, {
    value: '', files: [], dataset: {}, addEventListener() {}, replaceChildren() {},
  });
  return elements.get(id);
};
const network = [];
const context = vm.createContext({
  document: {getElementById: element, documentElement: {}, querySelectorAll: () => []},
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
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
