function toggleNotes(control) {
  const panel = document.getElementById(control.getAttribute('aria-controls'));
  const next = control.getAttribute('aria-expanded') !== 'true';
  control.setAttribute('aria-expanded', String(next));
  panel.hidden = !next;
}

function toggleHighlight(control) {
  const next = control.getAttribute('aria-pressed') !== 'true';
  control.setAttribute('aria-pressed', String(next));
  control.closest('.gallery-card').classList.toggle('is-highlighted', next);
}

function toggleRegistration(control) {
  const next = control.getAttribute('aria-pressed') !== 'true';
  control.setAttribute('aria-pressed', String(next));
  control.parentElement.querySelector('.print-marks').hidden = !next;
}

const controls = new Map([
  ['toggle-details', toggleNotes],
  ['highlight-plate', toggleHighlight],
  ['print-marks', toggleRegistration],
]);

for (const control of document.querySelectorAll('[data-control]')) {
  const invoke = controls.get(control.dataset.control);
  if (invoke) control.addEventListener('click', () => invoke(control));
}
