import { indexRules } from '../css/parse.mjs';

function headingKey(rule) {
  return JSON.stringify([rule.file, rule.type, rule.label, rule.context]);
}

function ordinalIndex(rules) {
  const counters = new Map();
  const index = new Map();
  for (const rule of rules) {
    const base = headingKey(rule);
    const ordinal = counters.get(base) ?? 0;
    counters.set(base, ordinal + 1);
    index.set(base + ':' + ordinal, rule);
  }
  return index;
}

function snapshot(rule, seen) {
  if (!rule) return null;
  return {
    id: rule.id,
    file: rule.file,
    label: rule.label,
    context: rule.context,
    line: rule.line,
    bytes: rule.bytes,
    scenes: seen.get(rule.id) ?? [],
  };
}

function collectScenes(runs) {
  const seen = new Map();
  for (const run of runs) {
    for (const rule of run.atlas.observations) {
      if (!rule.used) continue;
      const use = seen.get(rule.id) ?? new Set();
      use.add(run.scenario);
      seen.set(rule.id, use);
    }
  }
  return new Map([...seen].map(([key, use]) => [key, [...use].sort()]));
}

function compareRule(base, candidate, beforeSeen, afterSeen) {
  let status;
  if (!base) status = 'added';
  else if (!candidate) status = 'removed';
  else if (base.text !== candidate.text) status = 'edited';
  else if (JSON.stringify(beforeSeen.get(base.id)) !== JSON.stringify(afterSeen.get(candidate.id))) {
    status = 'usage-changed';
  } else status = 'unchanged';
  return {
    status,
    before: snapshot(base, beforeSeen),
    after: snapshot(candidate, afterSeen),
    byteChange: (candidate?.bytes ?? 0) - (base?.bytes ?? 0),
  };
}

export function compareRevisions(base, candidate, baseRuns, candidateRuns) {
  const baseIndex = ordinalIndex(indexRules(base));
  const newIndex = ordinalIndex(indexRules(candidate));
  const beforeSeen = collectScenes(baseRuns);
  const afterSeen = collectScenes(candidateRuns);
  const keys = [...new Set([...baseIndex.keys(), ...newIndex.keys()])];
  const rows = keys.map(key => compareRule(baseIndex.get(key), newIndex.get(key), beforeSeen, afterSeen));
  const counts = { added: 0, removed: 0, edited: 0, 'usage-changed': 0, unchanged: 0 };
  for (const row of rows) counts[row.status]++;
  return {
    before: { version: base.id, hash: base.hash, runs: baseRuns.map(run => run.id) },
    after: { version: candidate.id, hash: candidate.hash, runs: candidateRuns.map(run => run.id) },
    counts,
    rows,
  };
}
