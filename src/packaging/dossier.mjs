import { escapeHTML } from '../service/stages.mjs';

const theme = [
  ':root{font:15px system-ui,sans-serif;color:#20373a;background:#f8fbfa;}',
  'body{margin:2rem auto;max-width:74rem;padding:0 1rem;}',
  'h1{letter-spacing:-.04em;}',
  'h2{font-size:1.14rem;border-bottom:1px solid #c8d5d6;padding:.5rem 0;}',
  'table{border-collapse:collapse;width:100%;margin:1rem 0;font-size:.9rem;}',
  'td,th{text-align:left;padding:.42rem .56rem;border-bottom:1px solid #dce6e7;}',
  'th{background:#e4efed;vertical-align:bottom;}',
  'dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:.4rem 1rem;}',
  'dt{font-weight:700;}dd{margin:0;overflow-wrap:anywhere;}',
  'code{font-size:.86em;}',
].join('');

function tag(name, text) {
  return '<' + name + '>' + escapeHTML(text ?? '—') + '</' + name + '>';
}

function table(title, labels, rows) {
  if (!rows.length) return tag('h2', title) + tag('p', 'No entries.');
  const thead = labels.map(value => '<th scope="col">' + escapeHTML(value) + '</th>').join('');
  const tbody = rows.map(row => '<tr>' + row.map(value => tag('td', value)).join('') + '</tr>').join('');
  return tag('h2', title)
    + '<table><thead><tr>' + thead + '</tr></thead><tbody>' + tbody + '</tbody></table>';
}

function context(record) {
  const { facts, engine, styleTransferBytes } = record.recording;
  const elements = String(facts.elements) + ' elements, ' + String(facts.frames) + ' frames';
  const screen = [facts.viewport.width + ' × ' + facts.viewport.height, facts.media, facts.motion].join(' · ');
  const info = [
    ['Recording', record.id],
    ['Scene', record.scenario],
    ['Source revision', record.version],
    ['Source SHA-256', record.sourceHash],
    ['Captured at', record.createdAt],
    ['Chromium', engine.product],
    ['Browser conditions', screen],
    ['Page composition', elements],
    ['Reported stylesheet transfer', styleTransferBytes + ' B'],
  ];
  return '<dl>' + info.map(([key, value]) => tag('dt', key) + tag('dd', value)).join('') + '</dl>';
}

function timeline(record) {
  return table('Scenario steps', ['Step', 'Action', 'Elapsed on page'], record.recording.timeline.map(event => [
    event.step, event.action ?? 'navigation', event.at + ' ms',
  ]));
}

function sheets(record) {
  const styles = record.recording.requests.filter(request => request.type === 'Stylesheet');
  return table('Stylesheet requests', ['Path', 'Status', 'Encoding', 'Body bytes', 'Transferred', 'Start'], styles.map(request => [
    request.path,
    request.error ?? request.status,
    request.encoding,
    request.bodyBytes === null || request.bodyBytes === undefined ? null : request.bodyBytes + ' B',
    request.transferBytes === null ? null : request.transferBytes + ' B',
    request.start + ' ms',
  ]));
}

function rules(record) {
  const observations = record.atlas.observations.filter(row => row.used || row.matches > 0 || row.pseudoHosts);
  return table('Observed rules', ['Source file', 'Line', 'Selector', 'CDP use', 'Hosts', 'Terminal DOM matches'], observations.map(row => [
    row.file, row.line, row.label, row.used ? 'Observed' : 'No use observed',
    row.pseudoHosts ? row.hosts : null,
    row.matches,
  ]));
}

const pseudoStatus = {
  matched: 'Generated as declared',
  empty: 'Generated but empty',
  absent: 'Not generated',
  undetermined: 'Generated, content not literal',
  different: 'Generated other content',
};

function pseudoHosts(record) {
  const rows = [];
  for (const observation of record.atlas.observations) {
    for (const pseudo of observation.pseudos ?? []) {
      for (const host of pseudo.hosts) {
        rows.push([
          observation.label,
          host.mark,
          pseudo.position,
          pseudo.hostSelector,
          host.content,
          host.color,
          pseudoStatus[host.status] ?? host.status,
        ]);
      }
    }
  }
  return table('Pseudo-element hosts', ['Rule', 'Host', 'Position', 'Host selector', 'Computed content', 'Colour', 'Result'], rows);
}

function usageGaps(record) {
  return table('Unbound browser ranges', ['Source path', 'Start', 'End', 'Browser use'], record.atlas.unbound.map(range => [
    range.path, range.start, range.end, range.used ? 'Observed' : 'No use observed',
  ]));
}

function selectedWitnesses(record) {
  return table('Terminal witnesses', ['Mark', 'Text', 'Width', 'Height', 'Display', 'Foreground'], record.recording.witnesses.map(row => [
    row.mark,
    row.text,
    row.box.width + ' px',
    row.box.height + ' px',
    row.styles.display,
    row.styles.color,
  ]));
}

export function recordingDossier(record) {
  const title = 'Style recording · ' + record.scenario;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    tag('title', title),
    '<style>' + theme + '</style></head><body>',
    tag('h1', title),
    context(record),
    timeline(record),
    sheets(record),
    rules(record),
    pseudoHosts(record),
    usageGaps(record),
    selectedWitnesses(record),
    '</body></html>',
  ].join('\n');
}
