function evidenceGroup(row) {
  if (row.matches === null || row.unsupported) return 'without-dom';
  if (row.used && row.matches > 0) return 'used-and-matched';
  if (row.used) return 'used-only';
  if (row.matches > 0) return 'matched-only';
  return 'neither';
}

function evidenceCounts() {
  return {
    'used-and-matched': 0,
    'used-only': 0,
    'matched-only': 0,
    'without-dom': 0,
    neither: 0,
  };
}

function newEvidenceFile(file, label, kind) {
  return {
    file, label, kind,
    loaded: 0,
    observed: 0,
    rules: 0,
    matchedElements: 0,
    groups: evidenceCounts(),
  };
}

function indexEvidenceFiles(version) {
  return new Map(version.sheets.map(sheet => [
    sheet.file,
    newEvidenceFile(sheet.file, sheet.label, sheet.kind),
  ]));
}

function compareRuleEvidence(a, b) {
  return a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column;
}

export function recordingEvidence(version, observations) {
  const sources = indexEvidenceFiles(version);
  const groups = evidenceCounts();
  const differences = [];
  for (const row of observations) {
    const source = sources.get(row.file);
    const evidence = evidenceGroup(row);
    source.rules++;
    source.loaded += Number(row.loaded);
    source.observed += Number(row.used);
    groups[evidence]++;
    source.groups[evidence]++;
    source.matchedElements += row.matches ?? 0;
    if (evidence === 'used-only' || evidence === 'matched-only') {
      differences.push({
        evidence,
        rule: row.id,
        file: row.file,
        label: row.label,
        line: row.line,
        column: row.column,
        loaded: row.loaded,
        matches: row.matches,
      });
    }
  }
  return { groups, sources: [...sources.values()], differences: differences.sort(compareRuleEvidence) };
}

function bucketFor(property) {
  if (property.startsWith('--')) return 'tokens';
  if (/^(display|position|inset|width|height|size|block-size|inline-size|flex|grid|padding|margin|gap|align|justify)/.test(property)) {
    return 'layout';
  }
  if (/^(font|text|letter|line-height|word|white-space)/.test(property)) return 'type';
  if (/^(animation|transition|transform)/.test(property)) return 'motion';
  if (/^(color|background|border|outline|opacity|fill|stroke|filter|box-shadow)/.test(property)) return 'paint';
  return 'other';
}

function propertyBucket(id) {
  return { id, rules: 0, used: 0, bytes: 0, files: new Set() };
}

function emptyPropertyStats() {
  return new Map(['layout', 'type', 'motion', 'paint', 'tokens', 'other'].map(id => [id, propertyBucket(id)]));
}

export function summarizeProperties(version, rows) {
  const stats = emptyPropertyStats();
  const selected = new Map(rows.map(row => [row.id, row]));
  for (const sheet of version.sheets) {
    for (const rule of sheet.tree.rules) {
      const row = selected.get(rule.id);
      if (!row || !rule.properties.length) continue;
      const buckets = new Set(rule.properties.map(bucketFor));
      for (const key of buckets) {
        const bucket = stats.get(key);
        bucket.rules++;
        bucket.used += Number(row.scenes.length > 0);
        bucket.bytes += row.bytes;
        bucket.files.add(sheet.file);
      }
    }
  }
  return [...stats.values()].map(group => ({
    ...group,
    files: [...group.files].sort(),
  }));
}

export function scenarioFacets(rows, scenarios) {
  return scenarios.map(scenario => {
    const files = new Set();
    let used = 0;
    let bytes = 0;
    let uniqueBytes = 0;
    let sharedBytes = 0;
    for (const row of rows) {
      if (!row.scenes.includes(scenario)) continue;
      used++;
      bytes += row.bytes;
      files.add(row.file);
      if (row.scenes.length === 1) uniqueBytes += row.bytes;
      else sharedBytes += row.bytes;
    }
    return { scenario, used, bytes, uniqueBytes, sharedBytes, files: [...files].sort() };
  });
}
