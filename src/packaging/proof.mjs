import { selectorInventory } from '../atlas/observations.mjs';
import { captureScene } from '../recorder/capture.mjs';
import { withBrowser } from '../recorder/chromium.mjs';
import { styleRequests } from '../recorder/network.mjs';
import { sceneDelivery } from './plan.mjs';

export function documentPath(version, scenario, plan = null) {
  const path = '/stage/' + version + '/' + scenario;
  return plan === null ? path : path + '?plan=' + encodeURIComponent(plan);
}

function addChange(changes, mark, field, original, combined) {
  if (original !== combined) {
    changes.push({ mark, field, original, combined });
  }
}

function pseudoKind(styles) {
  const content = styles?.content;
  if (content === 'none' || content === 'normal' || content === undefined) return 'absent';
  return 'present';
}

export function compareWitnesses(original, combined) {
  const changes = [];
  const byMark = new Map(combined.map(row => [row.mark, row]));
  for (const source of original) {
    const match = byMark.get(source.mark);
    byMark.delete(source.mark);
    const isPseudo = source.kind === 'pseudo' || source.kind === 'pseudo-missing';
    if (!match) {
      if (isPseudo) {
        changes.push({
          mark: source.mark,
          host: source.host,
          position: source.position,
          field: 'presence',
          kind: 'disappeared',
          original: pseudoKind(source.styles),
          combined: 'absent',
        });
      } else {
        changes.push({ mark: source.mark, field: 'presence', original: true, combined: false });
      }
      continue;
    }
    if (!isPseudo) {
      addChange(changes, source.mark, 'text', source.text, match.text);
    }
    const fields = new Set([...Object.keys(source.styles), ...Object.keys(match.styles ?? {})]);
    for (const field of fields) {
      if (source.styles[field] === match.styles?.[field]) continue;
      const change = {
        mark: source.mark,
        field,
        original: source.styles[field] ?? null,
        combined: match.styles?.[field] ?? null,
      };
      if (isPseudo) {
        change.host = source.host;
        change.position = source.position;
        if (field === 'content') {
          change.kind = pseudoChangeKind(source.styles.content, match.styles?.content);
        }
      }
      changes.push(change);
    }
    for (const field of Object.keys(source.box)) {
      addChange(changes, source.mark, field, source.box[field], match.box[field]);
    }
  }
  for (const mark of byMark.keys()) {
    const extra = byMark.get(mark);
    if (extra?.kind === 'pseudo') {
      changes.push({
        mark,
        host: extra.host,
        position: extra.position,
        field: 'presence',
        kind: 'appeared',
        original: 'absent',
        combined: pseudoKind(extra.styles),
      });
    } else {
      changes.push({ mark, field: 'presence', original: false, combined: true });
    }
  }
  return changes;
}

function pseudoChangeKind(original, combined) {
  if (pseudoKind({ content: original }) === 'absent' && pseudoKind({ content: combined }) === 'present') {
    return 'appeared';
  }
  if (pseudoKind({ content: original }) === 'present' && pseudoKind({ content: combined }) === 'absent') {
    return 'disappeared';
  }
  const emptyBefore = original === '""' || original === "''";
  const emptyAfter = combined === '""' || combined === "''";
  if (emptyBefore && !emptyAfter) return 'filled';
  if (!emptyBefore && emptyAfter) return 'emptied';
  return 'changed';
}

export function compareRequests(plan, delivery, requests) {
  const missing = [];
  const errors = [];
  const actual = styleRequests(requests);
  const paths = new Set(actual.filter(row => row.status === 200).map(row => row.path));
  for (const name of delivery.files) {
    const path = '/bundle/' + plan.id + '/' + name;
    if (!paths.has(path)) missing.push(path);
  }
  for (const request of actual) {
    if (request.status !== 200 || request.error) {
      errors.push(request);
    }
  }
  return { missing, errors, actual };
}

function viewRecording(result) {
  return {
    facts: result.facts,
    engine: result.engine,
    timeline: result.timeline,
    witnesses: result.witnesses,
    requests: styleRequests(result.requests),
    styleTransferBytes: result.styleTransferBytes,
    stylesheetTransport: result.stylesheetTransport,
  };
}

export async function verifyPlan({ catalog, plan, origin, selected }) {
  const version = catalog.version(plan.source.version);
  const selectors = selectorInventory(version);
  const scenarios = selected ? [selected] : plan.scenarios;
  return withBrowser(async browser => {
    const rows = [];
    for (const name of scenarios) {
      const delivery = sceneDelivery(plan, name);
      const scenario = catalog.scenario(name);
      const settings = { origin, scenario, selectors };
      const original = await captureScene(browser, {
        ...settings,
        target: documentPath(version.id, name),
      });
      const combined = await captureScene(browser, {
        ...settings,
        target: documentPath(version.id, name, plan.id),
      });
      const changes = compareWitnesses(original.witnesses, combined.witnesses);
      const requests = compareRequests(plan, delivery, combined.requests);
      const pass = changes.length === 0 && requests.missing.length === 0 && requests.errors.length === 0;
      rows.push({
        scenario: name,
        pass,
        changes,
        requests,
        original: viewRecording(original),
        combined: viewRecording(combined),
      });
    }
    return {
      plan: plan.id,
      source: plan.source,
      rows,
      pass: rows.length > 0 && rows.every(row => row.pass),
      tested: scenarios.length,
      total: plan.scenarios.length,
    };
  });
}

export function releaseDecision(plan, proof) {
  const missing = plan.deliveries.filter(delivery => !proof?.rows.some(row => row.scenario === delivery.scenario));
  const problems = [];
  for (const delivery of missing) {
    problems.push({ scenario: delivery.scenario, reason: 'not-proofed' });
  }
  for (const row of proof?.rows ?? []) {
    if (!row.pass) problems.push({ scenario: row.scenario, reason: 'proof-differs' });
  }
  for (const delivery of plan.deliveries) {
    if (!delivery.withinBudget) problems.push({ scenario: delivery.scenario, reason: 'over-budget' });
  }
  return {
    eligible: problems.length === 0,
    plan: plan.id,
    proof: proof?.id ?? null,
    problems,
  };
}
