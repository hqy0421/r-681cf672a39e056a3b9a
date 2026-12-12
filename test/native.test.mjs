import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openCatalog } from '../src/catalog/workspace.mjs';
import { scenarioSpec } from '../src/catalog/validate.mjs';
import { parseStylesheet } from '../src/css/parse.mjs';
import { emitSheet, fileSizes, rewriteLocalReferences } from '../src/css/render.mjs';
import { declarationNames, segments } from '../src/css/scan.mjs';
import { alignRecording, selectorInventory } from '../src/atlas/observations.mjs';
import { makeMatrix, narrowMatrix } from '../src/atlas/matrix.mjs';
import { compareRevisions } from '../src/atlas/revision.mjs';
import { assemblePlan } from '../src/packaging/plan.mjs';
import { compareWitnesses, releaseDecision } from '../src/packaging/proof.mjs';
import { downloadPlan } from '../src/packaging/delivery.mjs';
import { makeSerialQueue, openArchive } from '../src/service/archive.mjs';

async function sample() {
  const catalog = await openCatalog();
  const version = catalog.version('folio');
  const sheet = version.sheet('exhibits.css');
  const rule = sheet.tree.rules.find(item => item.selector === '.overflow-card');
  const atlas = alignRecording({
    usage: [{ path: sheet.url, start: rule.start, end: rule.end, used: true, frame: 'test-frame' }],
    sheets: [{ path: sheet.url }],
    matches: [{ selector: rule.selector, count: 1, nodes: ['entry-card'] }],
  }, version);
  const run = { version: version.id, sourceHash: version.hash, atlas, scenario: 'entry-desk', id: 'run-sample' };
  return { catalog, version, sheet, rule, run };
}

test('catalog links owned styles and validates scene recipes', async () => {
  const { catalog, version } = await sample();
  const stage = catalog.scenario('gallery-reduced');
  assert.equal(stage.motion, 'reduce');
  assert.equal(version.entries.length, 2);
  assert.equal(version.sheets.length, 4);
  assert.throws(() => scenarioSpec({ ...stage, steps: [stage.steps[0], stage.steps[0]] }), /Duplicate step/);
  assert.throws(() => version.sheet('outside.css'), /Unknown stylesheet/);
  assert.match(version.hash, /^[0-9a-f]{64}$/);
});

test('CSS scanner handles quoted delimiters and nested groups using original offsets', () => {
  const text = '/* map 🗺 */\n@media screen {\n  [data-name="},"] { content: ";}"; --accent: #455; }\n}';
  const tree = parseStylesheet(text, 'map.css');
  const [rule] = tree.rules;
  assert.equal(rule.start, text.indexOf('[data'));
  assert.equal(rule.line, 3);
  assert.deepEqual(rule.context, ['@media screen']);
  assert.deepEqual(rule.properties, ['content', '--accent']);
  assert.deepEqual(segments(':is(.a,.b), [x="a,b"]', ','), [':is(.a,.b)', '[x="a,b"]']);
  assert.deepEqual(declarationNames('/* contrast */ Color: navy;'), ['color']);
  assert.throws(() => parseStylesheet('.x { color: olive;', 'bad.css'), SyntaxError);
});

test('emission preserves containing conditions and resolves owned relative URLs', () => {
  const text = '@import "./labels.css";\n@media screen { .a { color: red; } .b { color: black; } }';
  const tree = parseStylesheet(text, 'main.css');
  const css = emitSheet({ tree, text }, new Set(['main.css:0', 'main.css:1.1']));
  assert.match(css, /@media screen/);
  assert.match(css, /\.b/);
  assert.doesNotMatch(css, /\.a/);
  assert.match(rewriteLocalReferences(css, '/styles/v/main.css'), /"\/styles\/v\/labels.css"/);
  assert.equal(fileSizes('é').bytes, 2);
});

test('alignment uses owned source range and separates terminal matches', async () => {
  const { version, rule, run } = await sample();
  assert.ok(selectorInventory(version).includes(rule.selector));
  const row = run.atlas.observations.find(value => value.id === rule.id);
  assert.deepEqual(row.frames, ['test-frame']);
  assert.equal(row.matches, 1);
  assert.equal(run.atlas.evidence.groups['used-and-matched'], 1);
  assert.equal(run.atlas.summary.usedRules, 1);
});

test('a used pseudo rule lists the hosts that actually render the dot', async () => {
  const { catalog, version } = await sample();
  const sheet = version.sheet('exhibits.css');
  const rule = sheet.tree.rules.find(item => item.selector === '.availability::before');
  assert.ok(rule, 'fixture keeps the availability dot rule');
  const atlas = alignRecording({
    usage: [{ path: sheet.url, start: rule.start, end: rule.end, used: true, frame: 'pseudo-frame' }],
    sheets: [{ path: sheet.url }],
    matches: [{
      selector: rule.selector,
      count: 2,
      nodes: ['availability', 'gallery-accent'],
      unsupported: false,
      pseudos: [{
        position: 'before',
        hostSelector: '.availability',
        count: 2,
        hosts: [
          { mark: 'availability', content: '"● "', color: 'rgb(11, 104, 82)', display: 'inline', visibility: 'visible' },
          { mark: 'gallery-accent', content: 'none', color: 'rgb(39, 88, 88)', display: 'block', visibility: 'visible' },
        ],
      }],
    }],
  }, version);
  const row = atlas.observations.find(item => item.id === rule.id);
  assert.equal(row.used, true);
  assert.equal(row.pseudoHosts, true);
  assert.equal(row.hosts, 2);
  assert.equal(row.matches, 1);
  assert.deepEqual(row.nodes, ['availability']);
  const [pseudo] = row.pseudos;
  assert.deepEqual(pseudo.matched, ['availability']);
  assert.deepEqual(pseudo.absent, ['gallery-accent']);
  assert.equal(pseudo.generated, 1);
  assert.equal(atlas.summary.pseudoHosts, 2);
  assert.equal(atlas.summary.measuredMatches, 1);
  assert.ok(catalog);
});

test('proof reports a dot colour change, emptiness, disappearance and position', () => {
  const host = { mark: 'availability', styles: { display: 'block', color: 'rgb(41, 67, 77)' }, box: { width: 81.6, height: 30 }, text: 'Open' };
  const dot = (content, color = 'rgb(11, 104, 82)') => ({
    mark: 'availability::before', kind: 'pseudo', host: 'availability', position: 'before',
    styles: { content, color, display: 'inline', visibility: 'visible', opacity: '1' },
    box: { width: null, height: null }, text: content,
  });
  const recoloured = compareWitnesses([host, dot('"● "')], [host, dot('"● "', 'rgb(200, 0, 0)')]);
  assert.deepEqual(recoloured.map(change => change.field), ['color']);
  assert.equal(recoloured[0].host, 'availability');
  const emptied = compareWitnesses([host, dot('"● "')], [host, dot('""')]);
  assert.equal(emptied[0].field, 'content');
  assert.equal(emptied[0].kind, 'emptied');
  const gone = compareWitnesses([host, dot('"● "')], [host]);
  assert.equal(gone[0].field, 'presence');
  assert.equal(gone[0].kind, 'disappeared');
  assert.equal(gone[0].position, 'before');
  const appeared = compareWitnesses([host], [host, dot('"● "')]);
  assert.equal(appeared[0].kind, 'appeared');
});

test('proof keeps a shared host before and after positions apart', () => {
  const host = { mark: 'badge', styles: {}, box: { width: 40, height: 18 }, text: 'Open' };
  const before = {
    mark: 'badge::before', kind: 'pseudo', host: 'badge', position: 'before',
    styles: { content: '"● "', color: 'rgb(0, 0, 0)' }, box: { width: null, height: null }, text: '"● "',
  };
  const after = {
    mark: 'badge::after', kind: 'pseudo', host: 'badge', position: 'after',
    styles: { content: '" ●"', color: 'rgb(0, 0, 0)' }, box: { width: null, height: null }, text: '" ●"',
  };
  const changes = compareWitnesses([host, before, after], [host, before]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].mark, 'badge::after');
  assert.equal(changes[0].position, 'after');
  assert.equal(changes[0].kind, 'disappeared');
});

test('matrix filters scoped rule evidence and checks source identity', async () => {
  const { rule, version, run } = await sample();
  const matrix = makeMatrix(version, [run]);
  const scoped = narrowMatrix(matrix, { term: 'overflow', use: 'single' });
  assert.deepEqual(scoped.rows.map(row => row.id), [rule.id]);
  assert.equal(matrix.perScenario[0].uniqueBytes, rule.bytes);
  assert.throws(() => makeMatrix(version, [{ ...run, sourceHash: 'old' }]), /single source/);
});

test('a source revision review records text changes and preserves evidence references', async () => {
  const { catalog, version, run } = await sample();
  const after = catalog.version('revised');
  const review = compareRevisions(version, after, [run], []);
  assert.deepEqual(review.before.runs, [run.id]);
  assert.ok(review.counts.edited > 0);
  assert.ok(review.rows.some(row => row.status === 'removed' && row.before.label === '.overflow-card'));
});

test('split plan files carry their own digest, reserve is excluded from installation', async () => {
  const { rule, version, run } = await sample();
  const plan = assemblePlan({ version, runs: [run], pins: [rule.id], budget: 2000 });
  plan.id = 'plan-test';
  assert.ok(plan.files.some(file => file.target === 'reserve'));
  assert.equal(plan.allocations.find(row => row.id === rule.id).reason, 'retained-by-editor');
  assert.equal(plan.deliveries[0].files.some(name => name.includes('reserve')), false);
  assert.equal(plan.files[0].sha256.length, 64);
  const archive = downloadPlan(plan, version);
  assert.equal(archive.readUInt32LE(0), 0x04034b50);
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
  assert.ok(archive.includes(Buffer.from('manifest.json')));
  assert.ok(archive.includes(Buffer.from('css/' + plan.files[0].name)));
});

test('proof compares stored style and layout witnesses and release consumes the result', () => {
  const witness = { mark: 'p', text: 'Panel', styles: { color: 'green' }, box: { width: 300 } };
  const modified = { ...witness, styles: { color: 'orange' } };
  assert.equal(compareWitnesses([witness], [modified])[0].field, 'color');
  const plan = { id: 'plan-test', deliveries: [{ scenario: 'gallery', withinBudget: true }] };
  assert.equal(releaseDecision(plan, null).eligible, false);
  assert.equal(releaseDecision(plan, { id: 'proof-test', rows: [{ scenario: 'gallery', pass: true }] }).eligible, true);
});

test('archive keeps independent records and serial queue survives rejected jobs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'css-atlas-unit-'));
  try {
    const archive = openArchive(directory);
    assert.deepEqual(await archive.gather('runs'), []);
    const entries = await Promise.all([archive.save('runs', { number: 1 }), archive.save('runs', { number: 2 })]);
    assert.notEqual(entries[0].id, entries[1].id);
    assert.equal((await openArchive(directory).get('runs', entries[0].id)).number, 1);
    const queue = makeSerialQueue();
    const order = [];
    const broken = queue.enter(() => { order.push(1); throw new Error('sample'); });
    const next = queue.enter(() => { order.push(2); return 'open'; });
    await assert.rejects(broken, /sample/);
    assert.equal(await next, 'open');
    assert.deepEqual(order, [1, 2]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
