const navigation = [
  { id: 'entry-desk', title: 'Entry desk' },
  { id: 'gallery-guide', title: 'Gallery' },
  { id: 'print-proof', title: 'Print desk' },
];

export function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function styleLink(url) {
  return '<link rel="stylesheet" href="' + escapeHTML(url) + '">';
}

function navLinks(version, current) {
  return navigation.map(item => {
    const active = current === item.id ? ' aria-current="page"' : '';
    return '<a href="/stage/' + escapeHTML(version) + '/' + item.id + '"' + active + '>'
      + escapeHTML(item.title) + '</a>';
  }).join('');
}

function entryDesk() {
  return [
    '<section class="stage-intro" data-mark="entry-heading">',
    '<p class="kicker">Visitor services</p><h1>Evening admission</h1>',
    '<p>Prepare visitor bands and record the party’s next stop.</p>',
    '</section>',
    '<div class="card-grid" data-mark="entry-grid">',
    '<article class="card admission-card" data-mark="entry-card"><h2>Advance booking</h2>',
    '<p class="availability" data-mark="availability">Open</p>',
    '<p>Admit up to four visitors from the north lobby.</p>',
    '<button type="button" data-control="toggle-details" aria-expanded="false" aria-controls="entry-details">Group notes</button>',
    '<aside id="entry-details" class="entry-details" data-mark="group-notes" hidden>',
    '<strong class="late-note" data-mark="late-note">Hold one band until closing.</strong>',
    '<span class="note-foot">The reserve band belongs at the lobby desk.</span>',
    '</aside></article>',
    '<article class="card overflow-card" data-mark="entry-card"><h2>Walk-up visitors</h2>',
    '<p>Send larger parties to the side desk before admission.</p>',
    '<p class="desk-signal" data-mark="desk-signal">Collect a ticket stub</p>',
    '</article></div>',
  ].join('');
}

function gallery() {
  return [
    '<section class="stage-intro" data-mark="gallery-heading">',
    '<p class="kicker">Exhibition route</p><h1>Bay photographs</h1>',
    '<p>Review the available panels and open the mounted legend.</p></section>',
    '<div class="card-grid" data-mark="gallery-grid">',
    '<article class="card gallery-card" data-mark="gallery-card"><h2>Panel A</h2>',
    '<figure class="plate" data-mark="plate"><div class="plate-image"></div><figcaption>Blue inlet, 17:40</figcaption></figure>',
    '<button type="button" class="plate-button" data-control="highlight-plate" aria-pressed="false">Highlight panel</button>',
    '<span class="gallery-accent" data-mark="gallery-accent">West wing</span></article>',
    '<article class="card legend-card"><h2>Panel legend</h2>',
    '<p class="inline-legend" data-mark="inline-legend">Dark bars represent open water.</p>',
    '<iframe title="Mounted legend" class="legend-frame" data-mark="legend-frame" src="__FRAME__"></iframe>',
    '</article></div>',
  ].join('');
}

function printDesk() {
  return [
    '<section class="stage-intro" data-mark="print-heading">',
    '<p class="kicker">Production</p><h1>Run of show</h1>',
    '<p>Review the handout and enable the registration overlay.</p></section>',
    '<article class="card print-card" data-mark="print-card"><h2>Visitor handout</h2>',
    '<button type="button" data-control="print-marks" aria-pressed="false">Registration overlay</button>',
    '<div class="print-marks" data-mark="print-marks" hidden>Registration corners</div>',
    '<p class="print-only" data-mark="imprint">Edition 24 • North bay</p>',
    '<p class="press-stripe" data-mark="press-stripe">Separate the proof copies.</p>',
    '</article>',
  ].join('');
}

const stageBodies = new Map([
  ['entry', entryDesk],
  ['gallery', gallery],
  ['print', printDesk],
]);

export function stageDocument({ version, scenario, links }) {
  const head = '<title>' + escapeHTML(scenario.title) + ' · Atlas stage</title>';
  const kind = escapeHTML(scenario.stage);
  const frame = '/stage/' + escapeHTML(version.id) + '/legend-frame';
  const body = stageBodies.get(scenario.stage)().replace('__FRAME__', frame);
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    head,
    links.map(styleLink).join(''),
    '<script src="/web/stage.js" type="module"></script></head>',
    '<body data-stage="' + kind + '"><header class="site-head" data-mark="site-head">',
    '<a class="wordmark" href="/">North bay exhibition</a><nav aria-label="Sample scenes">',
    navLinks(version.id, scenario.id),
    '</nav></header><main class="exhibit" data-mark="exhibit">',
    body,
    '</main><footer class="site-foot" data-mark="site-foot">Local sample · Exhibition production</footer>',
    '</body></html>',
  ].join('');
}

export function legendDocument(version) {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mounted legend</title>',
    version.sheets.filter(sheet => sheet.kind === 'frame').map(sheet => styleLink(sheet.url)).join(''),
    '</head><body class="mounted-legend">',
    '<main class="legend-ink" data-mark="mounted-ink"><strong>Recessed panel</strong>',
    '<p>Follow the ridge toward the floor label.</p></main></body></html>',
  ].join('');
}
