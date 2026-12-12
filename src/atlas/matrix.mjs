import { indexRules } from '../css/parse.mjs';
import { scopeNotes } from './observations.mjs';
import { scenarioFacets, summarizeProperties } from './facets.mjs';

function scenarioOrder(runs) {
  return [...new Set(runs.map(run => run.scenario))].sort();
}

function evidenceIndex(runs) {
  const byRule = new Map();
  for (const run of runs) {
    for (const observation of run.atlas.observations) {
      const row = byRule.get(observation.id) ?? [];
      row.push({
        run: run.id,
        scenario: run.scenario,
        used: observation.used,
        loaded: observation.loaded,
        matches: observation.matches,
        hosts: observation.hosts ?? null,
        pseudoHosts: observation.pseudoHosts ?? false,
      });
      byRule.set(observation.id, row);
    }
  }
  return byRule;
}

function scopeOf(observations, value) {
  return [...new Set(observations.filter(row => row[value]).map(row => row.scenario))].sort();
}

function useLabel(used, loaded, total, type) {
  if (type !== 'rule') return 'structural';
  if (used.length === 0) return loaded.length ? 'unobserved' : 'unloaded';
  if (used.length === total && total > 1) return 'all';
  return used.length === 1 ? 'single' : 'several';
}

function summarizeRules(rules) {
  const counts = { all: 0, single: 0, several: 0, unobserved: 0, unloaded: 0, structural: 0 };
  let usedBytes = 0;
  let totalBytes = 0;
  for (const rule of rules) {
    totalBytes += rule.bytes;
    counts[rule.usage]++;
    if (rule.scenes.length > 0) usedBytes += rule.bytes;
  }
  return { counts, usedBytes, totalBytes, rules: rules.length };
}

export function makeMatrix(version, runs) {
  for (const run of runs) {
    if (run.sourceHash !== version.hash || run.version !== version.id) {
      throw new TypeError('Select recordings from a single source revision');
    }
  }
  const scenarios = scenarioOrder(runs);
  const byRule = evidenceIndex(runs);
  const rows = indexRules(version).map(rule => {
    const observations = byRule.get(rule.id) ?? [];
    const used = scopeOf(observations, 'used');
    const loaded = scopeOf(observations, 'loaded');
    const pseudo = observations.some(row => row.pseudoHosts);
    const hosts = observations.reduce((most, row) => Math.max(most, row.hosts ?? 0), 0);
    return {
      id: rule.id,
      file: rule.file,
      sourceKind: rule.sourceKind,
      line: rule.line,
      label: rule.label,
      type: rule.type,
      context: rule.context,
      bytes: rule.bytes,
      scenes: used,
      loaded,
      hosts: pseudo ? hosts : null,
      pseudo,
      usage: useLabel(used, loaded, scenarios.length, rule.type),
      observations,
    };
  });
  const files = version.sheets.map(sheet => ({
    file: sheet.file,
    label: sheet.label,
    kind: sheet.kind,
    ...summarizeRules(rows.filter(row => row.file === sheet.file)),
  }));
  return {
    version: version.id,
    sourceHash: version.hash,
    scenarios,
    scopes: scopeNotes(runs),
    files,
    rows,
    properties: summarizeProperties(version, rows),
    perScenario: scenarioFacets(rows, scenarios),
    summary: summarizeRules(rows),
  };
}

export function narrowMatrix(matrix, filter) {
  const term = (filter.term ?? '').trim().toLowerCase();
  const rules = matrix.rows.filter(row => {
    if (filter.file && filter.file !== row.file) return false;
    if (filter.use && filter.use !== row.usage) return false;
    if (filter.scene && !row.scenes.includes(filter.scene)) return false;
    return !term || [row.file, row.label, ...row.context].some(value => value.toLowerCase().includes(term));
  });
  return { ...matrix, rows: rules, visible: summarizeRules(rules) };
}
