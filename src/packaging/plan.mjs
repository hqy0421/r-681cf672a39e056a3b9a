import { makeMatrix } from '../atlas/matrix.mjs';
import { indexRules } from '../css/parse.mjs';
import { contentHash, emitSheet, fileSizes, rewriteLocalReferences } from '../css/render.mjs';

function allocation(rule, pinned) {
  if (rule.sourceKind !== 'entry') return { targets: [], reason: 'linked-source' };
  if (pinned.has(rule.id)) return { targets: ['shared'], reason: 'retained-by-editor' };
  if (rule.type !== 'rule') return { targets: ['shared'], reason: 'structural' };
  if (rule.scenes.length > 1) return { targets: ['shared'], reason: 'multiple-scenes' };
  if (rule.scenes.length === 1) return { targets: rule.scenes, reason: 'one-scene' };
  return { targets: ['reserve'], reason: 'no-observed-use' };
}

function indexAssignments(rows) {
  const index = new Map();
  for (const row of rows) {
    for (const destination of row.targets) {
      const key = row.file + '/' + destination;
      const list = index.get(key) ?? new Set();
      list.add(row.id);
      index.set(key, list);
    }
  }
  return index;
}

function cssFile(sheet, target, css, count) {
  const name = sheet.file.replace(/\.css$/, '') + '--' + target + '.css';
  return {
    name,
    target,
    source: sheet.file,
    rules: count,
    sha256: contentHash(css),
    ...fileSizes(css),
    css,
  };
}

function renderFiles(version, scenes, assigned) {
  const files = [];
  for (const sheet of version.entries) {
    for (const target of ['shared', ...scenes, 'reserve']) {
      const ids = assigned.get(sheet.file + '/' + target);
      if (!ids) continue;
      const css = rewriteLocalReferences(emitSheet(sheet, ids), sheet.url);
      if (css) files.push(cssFile(sheet, target, css, ids.size));
    }
  }
  return files;
}

function sum(files, key) {
  return files.reduce((total, file) => total + file[key], 0);
}

function delivery(files, scenario, budget) {
  const used = files.filter(file => file.target === 'shared' || file.target === scenario);
  const gzip = sum(used, 'gzip');
  return {
    scenario,
    files: used.map(file => file.name),
    bytes: sum(used, 'bytes'),
    gzip,
    brotli: sum(used, 'brotli'),
    requests: used.length,
    budget,
    withinBudget: gzip <= budget,
  };
}

function normalizePins(version, pins) {
  const known = new Map(indexRules(version).map(rule => [rule.id, rule]));
  for (const id of pins) {
    if (known.get(id)?.sourceKind !== 'entry') {
      throw new TypeError('Pin must refer to a rule in an entry stylesheet: ' + id);
    }
  }
  return new Set(pins);
}

export function assemblePlan({ version, runs, pins, budget }) {
  const matrix = makeMatrix(version, runs);
  const pinned = normalizePins(version, pins);
  const allocations = matrix.rows.map(rule => ({
    id: rule.id,
    file: rule.file,
    label: rule.label,
    scenes: rule.scenes,
    ...allocation(rule, pinned),
  }));
  const files = renderFiles(version, matrix.scenarios, indexAssignments(allocations));
  const deliveries = matrix.scenarios.map(scenario => delivery(files, scenario, budget));
  return {
    source: { version: version.id, hash: version.hash },
    scenarios: matrix.scenarios,
    pins: [...pinned],
    runIds: runs.map(run => run.id),
    allocations,
    files,
    deliveries,
    budget,
    totals: {
      original: version.stylesheetBytes,
      generated: sum(files, 'bytes'),
      reserve: sum(files.filter(file => file.target === 'reserve'), 'bytes'),
      gzip: sum(files, 'gzip'),
    },
  };
}

export function publicPlan(plan) {
  const files = plan.files.map(({ css, ...evidence }) => evidence);
  return { ...plan, files };
}

export function sceneDelivery(plan, scenario) {
  const delivery = plan.deliveries.find(row => row.scenario === scenario);
  if (!delivery) {
    const problem = new Error('Plan did not include scene ' + scenario);
    problem.status = 404;
    throw problem;
  }
  return delivery;
}

export function assetFor(plan, name) {
  const file = plan.files.find(item => item.name === name);
  if (!file) {
    const problem = new Error('Plan has no file ' + name);
    problem.status = 404;
    throw problem;
  }
  return file;
}
