import { indexRules, sourceExcerpt } from '../css/parse.mjs';
import { findMarker, segments } from '../css/scan.mjs';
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

function ruleBody(text) {
  const open = findMarker(text, 0, '{');
  if (open >= text.length || text[open] !== '{') return '';
  const close = findMarker(text, open + 1, '}');
  return text.slice(open + 1, close);
}

function declarationValue(rule, name) {
  if (!rule || rule.type !== 'rule') return null;
  for (const part of segments(ruleBody(rule.text), ';')) {
    const colon = findMarker(part, 0, ':');
    if (colon >= part.length) continue;
    if (part.slice(0, colon).trim().toLowerCase() === name) {
      return part.slice(colon + 1).trim();
    }
  }
  return null;
}

function decodeEscapes(value) {
  return value.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|([\s\S]))/g, (whole, hex, character) => {
    if (hex) {
      const point = parseInt(hex, 16);
      return Number.isFinite(point) && point <= 0x10ffff ? String.fromCodePoint(point) : '';
    }
    return character;
  });
}

function literalContent(value) {
  if (value === null || value === undefined) return null;
  const match = /^(["'])([\s\S]*)\1$/.exec(value.trim());
  return match ? decodeEscapes(match[2]) : null;
}

function absentContent(value) {
  return value === 'none' || value === 'normal';
}

export function describePseudo(rule, match) {
  const terms = match?.pseudos ?? (match?.pseudo ? [match.pseudo] : []);
  if (terms.length === 0 || rule.type !== 'rule') return [];
  const declared = declarationValue(rule, 'content');
  if (declared === null) return [];
  const expected = literalContent(declared);
  return terms.map(term => {
    const rows = (term.hosts ?? []).map(host => {
      const computed = literalContent(host.content);
      let status;
      if (absentContent(host.content)) {
        status = 'absent';
      } else if (expected === null) {
        status = 'undetermined';
      } else if (computed === expected) {
        status = 'matched';
      } else if (computed === '') {
        status = 'empty';
      } else {
        status = 'different';
      }
      return {
        mark: host.mark,
        content: host.content,
        color: host.color,
        display: host.display,
        visibility: host.visibility,
        status,
      };
    });
    const marks = status => rows.filter(row => row.status === status).map(row => row.mark);
    return {
      position: term.position,
      hostSelector: term.hostSelector,
      declared,
      expected,
      count: term.count ?? rows.length,
      generated: rows.filter(row => row.status !== 'absent').length,
      matched: marks('matched'),
      empty: marks('empty'),
      absent: marks('absent'),
      undetermined: marks('undetermined'),
      different: rows.filter(row => row.status === 'different'),
      hosts: rows,
    };
  });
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
    const pseudos = describePseudo(rule, match);
    const frames = used.get(rule.id);
    const displayed = [...new Set(pseudos.flatMap(pseudo => pseudo.matched))];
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
      hosts: pseudos.length > 0 ? (match?.count ?? 0) : null,
      matches: pseudos.length > 0 ? displayed.length : (match?.count ?? null),
      nodes: pseudos.length > 0 ? displayed.slice(0, 8) : (match?.nodes ?? []),
      unsupported: match?.unsupported ?? false,
      pseudoHosts: pseudos.length > 0,
      pseudos: pseudos.map(pseudo => ({
        position: pseudo.position,
        hostSelector: pseudo.hostSelector,
        declared: pseudo.declared,
        expected: pseudo.expected,
        generated: pseudo.generated,
        matched: pseudo.matched,
        empty: pseudo.empty,
        absent: pseudo.absent,
        undetermined: pseudo.undetermined,
        different: pseudo.different,
        hosts: pseudo.hosts,
      })),
    };
  });
  const pseudoHostMarks = new Set();
  for (const rule of observations) {
    for (const pseudo of rule.pseudos) {
      for (const mark of [...pseudo.matched, ...pseudo.empty, ...pseudo.absent, ...pseudo.undetermined]) {
        pseudoHostMarks.add(mark);
      }
      for (const row of pseudo.different) pseudoHostMarks.add(row.mark);
    }
  }
  return {
    observations,
    unbound,
    evidence: recordingEvidence(version, observations),
    summary: {
      ownedRules: observations.length,
      loadedRules: observations.filter(rule => rule.loaded).length,
      usedRules: observations.filter(rule => rule.used).length,
      measuredMatches: observations.filter(rule => (rule.matches ?? 0) > 0).length,
      pseudoRules: observations.filter(rule => rule.pseudoHosts).length,
      pseudoHosts: pseudoHostMarks.size,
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
