import { indexRules, sourceExcerpt } from '../css/parse.mjs';
import { recordingEvidence } from './facets.mjs';

function groupBy(values, keyOf) {
  const groups = new Map();
  for (const value of values) {
    const key = keyOf(value);
    const members = groups.get(key) ?? [];
    members.push(value);
    groups.set(key, members);
  }
  return groups;
}

function bestRule(range, rules) {
  const exact = rules.find(rule => rule.start === range.start && rule.end === range.end);
  if (exact) return exact;
  const enclosing = rules.filter(rule => rule.start <= range.start && rule.end >= range.end);
  return enclosing.length === 1 ? enclosing[0] : null;
}

export function alignRecording(recording, version) {
  const rules = indexRules(version);
  const byPath = groupBy(rules, rule => rule.url);
  const bySelector = new Map(recording.matches.map(match => [match.selector, match]));
  const used = new Map();
  const unbound = [];
  for (const range of recording.usage) {
    const candidate = bestRule(range, byPath.get(range.path) ?? []);
    if (!candidate) {
      unbound.push(range);
    } else if (range.used) {
      if (!used.has(candidate.id)) {
        used.set(candidate.id, new Set());
      }
      used.get(candidate.id).add(range.frame);
    }
  }
  const present = new Set(recording.sheets.map(sheet => sheet.path));
  const observations = rules.map(rule => {
    const match = bySelector.get(rule.selector);
    const frames = used.get(rule.id);
    return {
      id: rule.id,
      file: rule.file,
      selector: rule.selector,
      label: rule.label,
      sourceKind: rule.sourceKind,
      context: rule.context,
      line: rule.line,
      column: rule.column,
      bytes: rule.bytes,
      loaded: present.has(rule.url),
      used: frames !== undefined,
      frames: [...(frames ?? [])],
      matches: match?.count ?? null,
      nodes: match?.nodes ?? [],
      unsupported: match?.unsupported ?? false,
    };
  });
  return {
    observations,
    unbound,
    evidence: recordingEvidence(version, observations),
    summary: {
      ownedRules: observations.length,
      loadedRules: observations.filter(rule => rule.loaded).length,
      usedRules: observations.filter(rule => rule.used).length,
      measuredMatches: observations.filter(rule => (rule.matches ?? 0) > 0).length,
      unboundRanges: unbound.length,
    },
  };
}

export function selectorInventory(version) {
  const selectors = indexRules(version).flatMap(rule => rule.selector ? [rule.selector] : []);
  return [...new Set(selectors)];
}

export function ruleDetail(version, id) {
  const rule = indexRules(version).find(item => item.id === id);
  if (!rule) {
    const error = new Error('Unknown rule: ' + id);
    error.status = 404;
    throw error;
  }
  return {
    ...rule,
    sourceUrl: rule.url + '#line-' + rule.line,
    text: sourceExcerpt(rule),
  };
}

export function describeRun(run) {
  return {
    id: run.id,
    createdAt: run.createdAt,
    version: run.version,
    sourceHash: run.sourceHash,
    scenario: run.scenario,
    condition: run.condition,
    browser: run.recording.engine.product,
    ruleCount: run.atlas.summary.usedRules,
    requestBytes: run.recording.styleTransferBytes,
  };
}

export function scopeNotes(runs) {
  const rows = new Map();
  for (const run of runs) {
    const entry = rows.get(run.scenario) ?? { scenario: run.scenario, runs: 0, conditions: [] };
    entry.runs++;
    entry.conditions.push(run.condition);
    rows.set(run.scenario, entry);
  }
  return [...rows.values()];
}
