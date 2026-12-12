import { choose, empty, pick, request } from './client.js';
import {
  captureDetail, matrixView, planDetail, plans, proofDetail,
  recordings, revisions, ruleView, useFilters,
} from './panels.js';

const state = {
  selected: new Set(),
  pins: new Set(),
  version: null,
  activePlan: null,
  scope: null,
  busy: false,
};

function announce(message, style = 'normal') {
  const status = pick('status');
  status.textContent = message;
  status.dataset.state = style;
}

function versionOptions() {
  return state.scope.versions.map(version => ({ id: version.id, title: version.id }));
}

function currentScenario() {
  return state.scope.scenarios.find(scenario => scenario.id === pick('scenario').value);
}

function currentVersion() {
  return state.scope.versions.find(version => version.id === state.version);
}

function syncScenario() {
  const scenario = currentScenario();
  pick('width').value = scenario.viewport.width;
  pick('height').value = scenario.viewport.height;
  pick('scenario-note').textContent = scenario.note + ' · ' + scenario.mode + ' media';
  pick('stage-link').href = '/stage/' + state.version + '/' + scenario.id;
}

function syncVersion() {
  const version = currentVersion();
  const files = version.sheets.map(sheet => ({ id: sheet.file, title: sheet.file }));
  choose(pick('file-filter'), [{ id: '', title: 'All stylesheets' }, ...files]);
  pick('source-stat').textContent = version.sheets.length + ' owned stylesheets · ' + version.id;
  pick('pin-count').textContent = state.pins.size + ' retained rules';
  syncScenario();
}

async function perform(working, finished, operation) {
  if (state.busy) return;
  state.busy = true;
  const fields = [...document.querySelectorAll('button, input, select')];
  for (const field of fields) field.disabled = true;
  announce(working);
  try {
    await operation();
    announce(finished, 'success');
  } catch (error) {
    announce(error.message, 'error');
  } finally {
    for (const field of fields) field.disabled = false;
    state.busy = false;
  }
}

function selectRun(id, marked) {
  if (marked) state.selected.add(id);
  else state.selected.delete(id);
}

async function showRecording(id) {
  const run = await request('/runs/' + id);
  pick('capture-detail').replaceChildren(captureDetail(run));
}

async function refreshRecordings() {
  const all = await request('/runs');
  const shown = all.filter(run => run.version === state.version);
  const live = new Set(shown.map(run => run.id));
  state.selected = new Set([...state.selected].filter(id => live.has(id)));
  pick('recordings').replaceChildren(recordings(shown, state.selected, selectRun, id =>
    perform('Opening recording…', 'Recording opened.', () => showRecording(id))));
}

function captureInput() {
  return {
    version: state.version,
    scenario: currentScenario().id,
    viewport: { width: pick('width').valueAsNumber, height: pick('height').valueAsNumber },
  };
}

async function record() {
  const { run } = await request('/runs', captureInput());
  selectRun(run.id, true);
  await refreshRecordings();
  await showRecording(run.id);
}

async function showRule(id) {
  const rule = await request('/rules/' + state.version + '/' + encodeURIComponent(id));
  const pinned = state.pins.has(rule.id);
  pick('rule-detail').replaceChildren(ruleView(rule, pinned, () => {
    if (pinned) state.pins.delete(rule.id);
    else state.pins.add(rule.id);
    pick('pin-count').textContent = state.pins.size + ' retained rules';
    perform('Updating retention selection…', 'Retention selection updated.', () => showRule(id));
  }));
}

function baseSelection() {
  if (state.selected.size === 0) throw new Error('Select at least one recording.');
  return { version: state.version, runs: [...state.selected] };
}

async function inspectMatrix() {
  const selection = baseSelection();
  const matrix = await request('/matrix', {
    ...selection,
    filter: {
      term: pick('rule-search').value,
      file: pick('file-filter').value,
      use: pick('use-filter').value,
    },
  });
  pick('inventory').replaceChildren(matrixView(matrix, id =>
    perform('Opening source rule…', 'Source rule opened.', () => showRule(id))));
}

async function compare() {
  const report = await request('/revision', {
    before: pick('before').value,
    after: pick('after').value,
  });
  pick('revision-result').replaceChildren(revisions(report));
}

async function showProof(id) {
  const proof = await request('/proofs/' + id);
  pick('proof-detail').replaceChildren(proofDetail(proof));
}

async function proofPlan(scenario) {
  const plan = state.activePlan;
  const proof = await request('/plans/' + plan + '/proofs', scenario ? { scenario } : {});
  await showPlan(plan);
  await showProof(proof.id);
}

async function showPlan(id) {
  const [plan, reports, release] = await Promise.all([
    request('/plans/' + id),
    request('/plans/' + id + '/proofs'),
    request('/plans/' + id + '/release'),
  ]);
  state.activePlan = plan.id;
  pick('plan-detail').replaceChildren(planDetail(plan, reports, release,
    scenario => perform('Running Chromium proof…', 'Proof archived.', () => proofPlan(scenario)),
    reportId => perform('Opening archived proof…', 'Proof opened.', () => showProof(reportId))));
  pick('proof-detail').replaceChildren();
}

async function refreshPlans() {
  const all = await request('/plans');
  pick('plans').replaceChildren(plans(all, id =>
    perform('Opening plan…', 'Plan opened.', () => showPlan(id))));
}

async function buildPlan() {
  const plan = await request('/plans', {
    ...baseSelection(),
    budget: pick('budget').valueAsNumber,
    pins: [...state.pins],
  });
  await refreshPlans();
  await showPlan(plan.id);
}

function controlForm(form, waiting, complete, job) {
  pick(form).addEventListener('submit', event => {
    event.preventDefault();
    perform(waiting, complete, job);
  });
}

function bind() {
  pick('scenario').addEventListener('change', syncScenario);
  pick('version').addEventListener('change', () => perform('Changing source…', 'Source changed.', async () => {
    state.version = pick('version').value;
    state.pins.clear();
    state.selected.clear();
    syncVersion();
    await refreshRecordings();
    for (const id of ['capture-detail', 'inventory', 'rule-detail']) pick(id).replaceChildren();
  }));
  pick('inspect-selection').addEventListener('click', () =>
    perform('Aligning usage…', 'Usage matrix ready.', inspectMatrix));
  controlForm('record', 'Recording in Chromium…', 'Browser recording saved.', record);
  controlForm('matrix-filters', 'Filtering rules…', 'Usage matrix updated.', inspectMatrix);
  controlForm('revision', 'Comparing source revisions…', 'Revision comparison ready.', compare);
  controlForm('plan', 'Building split CSS…', 'Plan and stylesheets saved.', buildPlan);
}

await perform('Opening workroom…', 'Workroom ready.', async () => {
  state.scope = await request('/workroom');
  state.version = state.scope.versions[0].id;
  choose(pick('version'), versionOptions(), state.version);
  choose(pick('before'), versionOptions(), state.version);
  choose(pick('after'), versionOptions(), state.scope.versions.at(-1).id);
  choose(pick('scenario'), state.scope.scenarios);
  choose(pick('use-filter'), useFilters());
  syncVersion();
  bind();
  pick('inventory').replaceChildren(empty('Select recordings above to inspect rule use.'));
  await Promise.all([refreshRecordings(), refreshPlans()]);
});
