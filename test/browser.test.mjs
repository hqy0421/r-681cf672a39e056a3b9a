import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { startWorkroom } from '../src/service/http.mjs';
import { withBrowser } from '../src/recorder/chromium.mjs';

async function request(origin, path, body) {
  const response = await fetch(origin + '/api' + path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  assert.ok(response.ok, response.status + ': ' + JSON.stringify(json));
  return json;
}

async function checkDashboard(origin) {
  await withBrowser(async browser => {
    const connection = browser.connection;
    const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => connection.send(method, params, sessionId);
    await send('Page.enable');
    const ready = connection.event('Page.loadEventFired', sessionId);
    try {
      await Promise.all([send('Page.navigate', { url: origin + '/' }), ready.promise]);
      const seen = await send('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: 'new Promise(resolve => {let n=0; const seek=()=>{const button=document.querySelector("#record button");'
          + 'const status=document.querySelector("#status"); if((button && !button.disabled && status.dataset.state)||n++>75)'
          + 'resolve({title:document.title, status:status.textContent, count:document.querySelectorAll("#scenario option").length});'
          + 'else setTimeout(seek,25);};seek();})',
      });
      assert.deepEqual(seen.result.value, { title: 'CssUsageAtlas', status: 'Workroom ready.', count: 6 });
    } finally {
      ready.cancel();
    }
  });
}

test('a real Chromium dashboard records usage and serves a proofed split over HTTP', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'css-atlas-browser-'));
  const workroom = await startWorkroom({ directory });
  const api = (path, body) => request(workroom.origin, path, body);
  try {
    await checkDashboard(workroom.origin);
    const entry = await api('/runs', { version: 'folio', scenario: 'entry-desk' });
    const gallery = await api('/runs', { version: 'folio', scenario: 'gallery-guide' });
    assert.match(entry.run.browser, /Chrome|Chromium|HeadlessChrome/);
    const capture = await api('/runs/' + entry.run.id);
    const rule = capture.atlas.observations.find(row => row.selector === '.entry-details:not([hidden]) .late-note');
    assert.equal(rule.used, true);
    assert.equal(rule.matches, 0);
    const dot = capture.atlas.observations.find(row => row.selector === '.availability::before');
    assert.equal(dot.used, true);
    assert.equal(dot.pseudoHosts, true);
    assert.equal(dot.hosts, 1);
    assert.deepEqual(dot.nodes, ['availability']);
    assert.deepEqual(dot.pseudos[0].matched, ['availability']);
    assert.ok(capture.recording.witnesses.some(row => row.mark === 'availability::before' && row.kind === 'pseudo'));
    assert.ok(capture.recording.requests.some(row => row.path.endsWith('/annotation.css') && row.status === 200));
    const matrix = await api('/matrix', { version: 'folio', runs: [entry.run.id, gallery.run.id] });
    assert.deepEqual(matrix.scenarios, ['entry-desk', 'gallery-guide']);
    const plan = await api('/plans', { version: 'folio', runs: [entry.run.id, gallery.run.id], budget: 4_000 });
    const proof = await api('/plans/' + plan.id + '/proofs', {});
    assert.equal(proof.tested, 2);
    assert.equal(proof.pass, true);
    assert.ok(proof.rows.every(row => row.combined.requests.some(item => item.path.startsWith('/bundle/'))));
    assert.ok(proof.rows.every(row => row.combined.styleTransferBytes > 0));
    const entryProof = proof.rows.find(row => row.scenario === 'entry-desk');
    assert.ok(entryProof.original.witnesses.some(row => row.mark === 'availability::before'));
    assert.ok(entryProof.combined.witnesses.some(row => row.mark === 'availability::before'));
    const release = await api('/plans/' + plan.id + '/release');
    assert.equal(release.eligible, true);
    const zip = await fetch(workroom.origin + '/deliveries/' + plan.id + '.zip');
    assert.equal(zip.headers.get('content-type'), 'application/zip');
    assert.equal(Buffer.from(await zip.arrayBuffer()).readUInt32LE(0), 0x04034b50);
    const dossier = await fetch(workroom.origin + '/recordings/' + entry.run.id + '.html');
    assert.match(await dossier.text(), /Stylesheet requests/);
    console.log(JSON.stringify({
      browser: capture.recording.engine,
      scenes: matrix.scenarios,
      actualStylesheetRequests: proof.rows.map(row => ({ scene: row.scenario, requests: row.combined.requests.length })),
      realStylesheetTransfers: proof.rows.map(row => row.combined.styleTransferBytes),
    }));
  } finally {
    await workroom.close();
    await rm(directory, { recursive: true, force: true });
  }
});
