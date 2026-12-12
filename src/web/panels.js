import { button, bytes, detail, empty, heading, label, link, node, table, timestamp } from './client.js';

const useTerms = {
  all: 'Every selected scene',
  single: 'One scene',
  several: 'Several scenes',
  unobserved: 'Loaded; no use observed',
  unloaded: 'Unloaded',
  structural: 'Definition or directive',
};

export function useFilters() {
  return [
    { id: '', title: 'All rules' },
    ...Object.entries(useTerms).map(([id, title]) => ({ id, title })),
  ];
}

function group(children, className = 'details') {
  return node('div', { className }, ...children);
}

export function section(title, children) {
  return group([heading(title), ...children], 'result-section');
}

function statistics(entries) {
  return node('dl', { className: 'statistics' }, ...entries.map(([title, value]) => (
    node('div', {}, node('dt', { text: title }), node('dd', { text: value }))
  )));
}

function names(values) {
  return values.length ? values.join(', ') : '—';
}

export function recordings(rows, selected, toggle, open) {
  if (rows.length === 0) return empty('Record a scene to start the rule matrix.');
  return table(['Use', 'Scene', 'Revision', 'Viewport', 'Used rules', 'CSS transferred', 'Recording'], rows.map(run => {
    const viewport = run.condition.viewport;
    const check = node('input', { attrs: { type: 'checkbox', 'aria-label': 'Select ' + run.scenario + ', ' + timestamp(run.createdAt) } });
    check.checked = selected.has(run.id);
    check.addEventListener('change', () => toggle(run.id, check.checked));
    return [
      check,
      run.scenario,
      run.version,
      viewport.width + ' × ' + viewport.height,
      String(run.ruleCount),
      bytes(run.requestBytes),
      button(timestamp(run.createdAt), () => open(run.id), run.id),
    ];
  }));
}

function requestTable(requests) {
  if (!requests.length) return empty('No stylesheet requests observed.');
  return table(['Stylesheet', 'Status', 'Encoding', 'Body', 'Transferred', 'Start'], requests.map(request => [
    link(request.path, request.path, { target: '_blank' }),
    request.error || String(request.status ?? 'Pending'),
    request.encoding ?? '—',
    request.bodyBytes === null || request.bodyBytes === undefined ? '—' : bytes(request.bodyBytes),
    request.transferBytes === null ? '—' : bytes(request.transferBytes),
    request.start + ' ms',
  ]));
}

function timelineTable(timeline) {
  return table(['Step', 'Action', 'Page time'], timeline.map(point => [
    point.step,
    point.action ?? 'navigation',
    point.at + ' ms',
  ]));
}

export function captureDetail(run) {
  const { facts, engine, timeline, requests, styleTransferBytes } = run.recording;
  const used = run.atlas.observations.filter(row => row.used);
  return section(run.scenario + ' · ' + timestamp(run.createdAt), [
    statistics([
      ['Chromium', engine.product],
      ['Document elements', facts.elements],
      ['Used rules', run.atlas.summary.usedRules],
      ['Stylesheet transfer', bytes(styleTransferBytes)],
      ['Compressed body bytes', run.recording.stylesheetTransport ? bytes(run.recording.stylesheetTransport.bodyBytes) : '—'],
      ['Unmapped ranges', run.atlas.summary.unboundRanges],
      ['Pseudo hosts rendered', run.atlas.summary.pseudoHosts],
    ]),
    detail('Scenario timeline', false, timelineTable(timeline)),
    detail('Stylesheet requests', true, requestTable(requests.filter(entry => entry.type === 'Stylesheet'))),
    detail('Used rules and terminal DOM matches', false,
      table(['Rule', 'Location', 'Browser frames', 'Hosts', 'Rendered'], used.map(row => [
        row.label, row.file + ':' + row.line, String(row.frames.length),
        row.pseudoHosts ? String(row.hosts ?? 0) : '—', String(row.matches ?? '—'),
      ]))),
    pseudoDetail(used),
    evidenceDetail(run.atlas.evidence),
    group([
      link('Open recording JSON', '/api/runs/' + run.id, { target: '_blank' }),
      link('Download recording dossier', '/recordings/' + run.id + '.html', { download: run.id + '.html' }),
    ], 'inline-actions'),
  ]);
}

const pseudoStatusTerms = {
  matched: 'Generated as declared',
  empty: 'Generated but empty',
  absent: 'Not generated',
  undetermined: 'Generated; content not literal',
  different: 'Generated other content',
};

function pseudoDetail(rows) {
  const pseudoRows = rows.filter(row => row.pseudoHosts);
  if (pseudoRows.length === 0) return null;
  const hosts = pseudoRows.flatMap(row => row.pseudos.flatMap(pseudo => pseudo.hosts.map(host => ({
    rule: row.label,
    host: host.mark,
    position: pseudo.position,
    selector: pseudo.hostSelector,
    content: host.content,
    color: host.color,
    status: pseudoStatusTerms[host.status] ?? host.status,
  }))));
  if (hosts.length === 0) return null;
  return detail('Generated content on pseudo-element hosts', true,
    table(['Rule', 'Host', 'Position', 'Host selector', 'Computed content', 'Colour', 'Result'], hosts.map(row => [
      row.rule, row.host, row.position, row.selector, row.content, row.color, row.status,
    ])));
}

function evidenceDetail(evidence) {
  if (!evidence) return null;
  return detail('Reconcile CDP use and DOM matches', false, group([
    table(['Source file', 'Loaded rules', 'Observed rules', 'Used, no DOM match', 'DOM match, no observed use'],
      evidence.sources.map(source => [
        source.file, String(source.loaded), String(source.observed),
        String(source.groups['used-only']), String(source.groups['matched-only']),
      ])),
    table(['Rule', 'Source', 'Evidence', 'DOM matches'], evidence.differences.map(row => [
      row.label, row.file + ':' + row.line, row.evidence, String(row.matches),
    ])),
  ]));
}

function scopeCells(row, scenarios) {
  return scenarios.map(scene => {
    const active = row.scenes.includes(scene);
    const loaded = row.loaded.includes(scene);
    const description = active ? 'Used' : loaded ? 'Loaded' : 'Unloaded';
    return node('span', {
      text: description,
      className: active ? 'cell-used' : 'cell-idle',
      attrs: { title: scene + ': ' + description },
    });
  });
}

export function matrixView(matrix, openRule) {
  const count = matrix.visible ?? matrix.summary;
  return group([
    statistics([
      ['Rules shown', count.rules + ' / ' + matrix.summary.rules],
      ['Stylesheet bytes shown', bytes(count.totalBytes)],
      ['Observed-use bytes', bytes(count.usedBytes)],
      ['Scenes', matrix.scenarios.length],
    ]),
    detail('Source files', false,
      table(['File', 'Role', 'Rules', 'Source bytes', 'Used bytes'], matrix.files.map(file => [
        file.file, file.kind, String(file.rules), bytes(file.totalBytes), bytes(file.usedBytes),
      ]))),
    detail('Use by scene and property', false, group([
      table(['Scene', 'Used rules', 'Unique CSS', 'Shared CSS', 'Source files'], matrix.perScenario.map(scene => [
        scene.scenario, String(scene.used), bytes(scene.uniqueBytes), bytes(scene.sharedBytes), names(scene.files),
      ])),
      table(['Property group', 'Rules', 'Observed', 'Rule bytes', 'Source files'], matrix.properties.map(property => [
        property.id, String(property.rules), String(property.used), bytes(property.bytes), names(property.files),
      ])),
    ])),
    matrix.rows.length > 0
      ? table(['Source rule', 'Context', 'Evidence', 'Hosts', ...matrix.scenarios], matrix.rows.map(row => [
        group([
          button(row.label, () => openRule(row.id)),
          label(row.file + ':' + row.line),
        ], 'rule-cell'),
        names(row.context),
        useTerms[row.usage],
        row.pseudo ? String(row.hosts ?? 0) : '—',
        ...scopeCells(row, matrix.scenarios),
      ]))
      : empty('No rules match these filters.'),
  ]);
}

export function ruleView(rule, pinned, change) {
  const controls = [link('Open stylesheet', rule.url, { target: '_blank' })];
  if (rule.sourceKind === 'entry') {
    controls.unshift(button(pinned ? 'Remove retention' : 'Retain in shared files', change));
  }
  return section(rule.file + ':' + rule.line, [
    label(rule.label + (rule.context.length ? ' · ' + rule.context.join(' › ') : '')),
    node('pre', { text: rule.text, className: 'source' }),
    group(controls, 'inline-actions'),
  ]);
}

export function revisions(report) {
  const rows = report.rows.filter(row => row.status !== 'unchanged');
  const item = (rule) => rule
    ? group([label(rule.file + ':' + rule.line), node('code', { text: rule.label }), label(names(rule.scenes))], 'rule-cell')
    : null;
  return group([
    statistics(Object.entries(report.counts).map(([key, amount]) => [key.replace('-', ' '), amount])),
    rows.length
      ? table(['Change', report.before.version, report.after.version, 'Bytes Δ'], rows.map(row => [
        row.status, item(row.before), item(row.after), String(row.byteChange),
      ]))
      : empty('The selected revisions have no recorded rule differences.'),
  ]);
}

export function plans(rows, open) {
  if (!rows.length) return empty('Build a plan after selecting one or more recordings of the same revision.');
  return table(['Saved', 'Source', 'Scenes', 'Generated CSS', 'Scene budgets'], rows.map(plan => [
    button(timestamp(plan.createdAt), () => open(plan.id), plan.id),
    plan.source.version,
    names(plan.scenarios),
    bytes(plan.totals.generated),
    plan.overBudget ? String(plan.overBudget) + ' over budget' : 'Within budget',
  ]));
}

function planFiles(plan) {
  return table(['File', 'Scope', 'Rules', 'CSS', 'Gzip', 'Brotli'], plan.files.map(file => [
    link(file.name, '/bundle/' + plan.id + '/' + file.name + '?download', { download: file.name, title: file.sha256 }),
    file.target,
    String(file.rules),
    bytes(file.bytes),
    bytes(file.gzip),
    bytes(file.brotli),
  ]));
}

function deliveryTable(plan, check) {
  return table(['Scene', 'Preview', 'Files', 'Gzip', 'Budget', 'Chromium'], plan.deliveries.map(scene => [
    scene.scenario,
    link('Open combined', '/stage/' + plan.source.version + '/' + scene.scenario + '?plan=' + plan.id, { target: '_blank' }),
    String(scene.requests),
    bytes(scene.gzip),
    label(scene.withinBudget ? 'Within' : 'Over', scene.withinBudget ? 'ok' : 'warn'),
    button('Proof scene', () => check(scene.scenario)),
  ]));
}

function archiveReports(reports, view) {
  if (!reports.length) return empty('No proof has been run for this plan.');
  return table(['Saved proof', 'Status', 'Scenes checked'], reports.map(report => [
    button(timestamp(report.createdAt), () => view(report.id), report.id),
    label(report.pass ? 'Equivalent' : 'Different', report.pass ? 'ok' : 'warn'),
    String(report.tested) + ' / ' + String(report.total),
  ]));
}

export function planDetail(plan, reports, release, check, view) {
  const verdict = release.eligible ? 'Eligible for release' : 'Release pending';
  return section(plan.source.version + ' · ' + timestamp(plan.createdAt), [
    statistics([
      ['Original CSS', bytes(plan.totals.original)],
      ['Generated CSS', bytes(plan.totals.generated)],
      ['Held in reserve', bytes(plan.totals.reserve)],
      ['Gzip budget', bytes(plan.budget)],
    ]),
    group([
      label(verdict, release.eligible ? 'ok' : 'warn'),
      button('Proof all scenes', () => check()),
      link('Open plan JSON', '/api/plans/' + plan.id, { target: '_blank' }),
      link('Download installation ZIP', '/deliveries/' + plan.id + '.zip', { download: plan.id + '.zip' }),
    ], 'inline-actions'),
    release.problems.length
      ? node('ul', { className: 'release-problems' }, ...release.problems.map(issue => node('li', {
        text: issue.scenario + ' · ' + ({ 'proof-differs': 'proof differs', 'over-budget': 'over budget', 'not-proofed': 'proof missing' })[issue.reason],
      })))
      : null,
    deliveryTable(plan, check),
    detail('Download split stylesheets', true, planFiles(plan)),
    detail('Rule allocations', false, table(['Source rule', 'Used scenes', 'Placement', 'Reason'], plan.allocations.map(row => [
      row.label, names(row.scenes), names(row.targets), row.reason,
    ]))),
    detail('Archived proofs', true, archiveReports(reports, view)),
  ]);
}

const changeTerms = {
  appeared: 'Dot appeared',
  disappeared: 'Dot disappeared',
  filled: 'Dot became filled',
  emptied: 'Dot became empty',
  changed: 'Dot content changed',
};

function showDifference(rows) {
  if (!rows.length) return empty('Recorded witnesses agree.');
  return table(['Witness', 'Host', 'Position', 'Property', 'Change', 'Source', 'Combined'], rows.map(change => [
    change.mark,
    change.host ?? '—',
    change.position ?? '—',
    change.field,
    changeTerms[change.kind] ?? (change.field === 'presence' ? 'Removed / added' : ''),
    String(change.original),
    String(change.combined),
  ]));
}

export function proofDetail(proof) {
  const rows = proof.rows.map(row => detail(row.scenario + (row.pass ? ' · Equivalent' : ' · Different'), true, group([
    statistics([
      ['Witness differences', row.changes.length],
      ['Missing files', row.requests.missing.length],
      ['Source CSS transfer', bytes(row.original.styleTransferBytes)],
      ['Combined CSS transfer', bytes(row.combined.styleTransferBytes)],
    ]),
    showDifference(row.changes),
    ...row.requests.missing.map(path => node('p', { text: 'Missing ' + path, className: 'warn' })),
    detail('Combined stylesheet requests', false, requestTable(row.requests.actual)),
  ])));
  return section('Chromium proof · ' + timestamp(proof.createdAt), [
    label(proof.pass ? 'Tested scenes equivalent' : 'Differences found', proof.pass ? 'ok' : 'warn'),
    ...rows,
    link('Open complete proof JSON', '/api/proofs/' + proof.id, { target: '_blank' }),
  ]);
}
