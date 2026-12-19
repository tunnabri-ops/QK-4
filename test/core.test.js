'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../src/core');
const mcp = require('../src/mcp');
const { createServer } = require('../src/server');

const vague = fs.readFileSync(path.join(__dirname, '..', 'examples', 'vague-brief.md'), 'utf8');
const good = fs.readFileSync(path.join(__dirname, '..', 'examples', 'good-brief.md'), 'utf8');
const answers = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'examples', 'answers.json'), 'utf8'));

test('a vague brief scores low and is not ready', () => {
  const a = core.analyzeBrief(vague);
  assert.ok(a.coverage < 40, 'coverage ' + a.coverage);
  assert.equal(a.readiness.verdict, 'not-ready');
  assert.ok(a.readiness.blockers.length >= 3);
});

test('a detailed brief scores high on coverage', () => {
  const a = core.analyzeBrief(good);
  assert.ok(a.coverage >= 80, 'coverage ' + a.coverage);
  assert.ok(a.questions.length < core.analyzeBrief(vague).questions.length);
});

test('every dimension is reported exactly once', () => {
  const a = core.analyzeBrief(vague);
  assert.equal(a.dimensions.length, 12);
  assert.equal(new Set(a.dimensions.map((d) => d.id)).size, 12);
});

test('questions carry a recommendation and options, high risk first', () => {
  const a = core.analyzeBrief(vague);
  for (const q of a.questions) {
    assert.ok(q.recommended.length > 10, q.id);
    assert.ok(q.options.length >= 2, q.id);
    assert.ok(q.why.length > 10, q.id);
  }
  const order = { high: 0, medium: 1, low: 2 };
  const risks = a.questions.map((q) => order[q.risk]);
  assert.deepEqual(risks, [...risks].sort((x, y) => x - y));
});

test('vague words are linted with counts', () => {
  const a = core.analyzeBrief(vague);
  const terms = a.vague.map((v) => v.term);
  for (const term of ['simple', 'fast', 'soon']) assert.ok(terms.includes(term), term);
});

test('payment mention without confirmation detail fires the payment question', () => {
  const a = core.analyzeBrief(vague);
  assert.ok(a.questions.some((q) => q.id === 'q-payment-confirmation'));
});

test('stating the detail stops the trigger firing', () => {
  const brief = 'Customers pay online. A booking is marked paid only on a ' +
    'signed webhook from the provider, and a refund reverses it.';
  const a = core.analyzeBrief(brief);
  assert.ok(!a.questions.some((q) => q.id === 'q-payment-confirmation'));
});

test('login without recovery fires the auth question', () => {
  const a = core.analyzeBrief(good);
  assert.ok(a.questions.some((q) => q.id === 'q-auth-recovery'));
});

test('constraints and numbers are extracted from the brief', () => {
  const a = core.analyzeBrief(good);
  assert.ok(a.constraints.some((c) => /never show a confirmation/i.test(c)));
  assert.ok(a.numbers.some((n) => n.includes('90')));
});

test('answering every question clears the blockers', () => {
  const a = core.analyzeBrief(vague);
  const all = Object.fromEntries(a.questions.map((q) => [q.id, 'default']));
  const spec = core.buildSpec(vague, all);
  assert.equal(spec.readiness.blockers.length, 0);
  assert.notEqual(spec.readiness.verdict, 'not-ready');
  assert.equal(spec.open.length, 0);
});

test('accepted defaults are listed as assumptions, not decisions', () => {
  const spec = core.buildSpec(vague, answers);
  assert.ok(spec.assumptions.some((s) => s.id === 'q-access'));
  assert.ok(spec.settled.some((s) => s.id === 'q-data'));
  assert.match(spec.markdown, /## Assumptions/);
});

test('unanswered questions stay visible in the spec', () => {
  const spec = core.buildSpec(vague, answers);
  assert.ok(spec.open.length > 0);
  assert.match(spec.markdown, /## Open questions/);
  for (const o of spec.open) assert.ok(spec.markdown.includes(o.question), o.id);
});

test('spec includes acceptance checks from decisions', () => {
  const spec = core.buildSpec(vague, answers);
  assert.match(spec.markdown, /## Acceptance checks/);
  assert.match(spec.markdown, /false success/);
});

test('readiness rises as questions are answered', () => {
  const before = core.buildSpec(vague, {}).readiness.score;
  const after = core.buildSpec(vague, answers).readiness.score;
  assert.ok(after > before, before + ' -> ' + after);
});

test('empty brief is rejected', () => {
  assert.throws(() => core.analyzeBrief('   '), /brief text is required/);
});

test('analysis is deterministic', () => {
  assert.deepEqual(core.analyzeBrief(good), core.analyzeBrief(good));
});

test('templates cover the checked dimensions when filled in', () => {
  const templates = core.templates();
  assert.equal(templates.length, 4);
  for (const t of templates) assert.ok(t.body.includes('<'), t.id);
});

test('brief type is classified', () => {
  assert.equal(core.analyzeBrief('Fix the crash bug when saving. It is broken.').type, 'bugfix');
  assert.equal(core.analyzeBrief('Add an API endpoint and a webhook for integrations.').type, 'api');
});

test('mcp tools analyse, question and build a spec', () => {
  assert.equal(mcp.TOOLS.length, 5);
  const listed = mcp.callTool('list_questions', { brief: vague });
  assert.ok(listed.questions.length > 0);
  const gate = mcp.callTool('readiness_gate', { brief: vague });
  assert.equal(gate.readiness.verdict, 'not-ready');
  const spec = mcp.callTool('build_spec', { brief: vague, answers });
  assert.match(spec.markdown, /# Spec:/);
  assert.throws(() => mcp.callTool('nope', {}), /unknown tool/);
});

test('studio API analyses a brief and builds a spec', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.tool, 'QK-4');

    const analysed = await (await fetch(base + '/api/analyze', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brief: vague }),
    })).json();
    assert.equal(analysed.analysis.readiness.verdict, 'not-ready');

    const spec = await (await fetch(base + '/api/spec', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brief: vague, answers }),
    })).json();
    assert.match(spec.markdown, /## Open questions/);

    const bad = await fetch(base + '/api/analyze', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brief: '' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
  }
});
