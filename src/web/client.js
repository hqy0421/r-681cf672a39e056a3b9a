export const pick = id => document.getElementById(id);

export function node(tag, { className, text, attrs = {} } = {}, ...children) {
  const value = document.createElement(tag);
  if (className) value.className = className;
  if (text !== undefined) value.textContent = String(text);
  for (const [name, data] of Object.entries(attrs)) value.setAttribute(name, data);
  for (const child of children) {
    if (child !== undefined && child !== null) value.append(child);
  }
  return value;
}

export function label(text, className = 'muted') {
  return node('span', { text, className });
}

export function heading(text) {
  return node('h3', { text });
}

export function button(text, activate, title = '') {
  const element = node('button', {
    text,
    className: 'secondary small',
    attrs: { type: 'button', title },
  });
  element.addEventListener('click', activate);
  return element;
}

export function link(text, href, { target, title, download } = {}) {
  const element = node('a', { text, attrs: { href } });
  if (target) {
    element.target = target;
    element.rel = 'noopener';
  }
  if (title) element.title = title;
  if (download !== undefined) element.download = download;
  return element;
}

export function empty(text) {
  return node('p', { text, className: 'empty' });
}

export function choose(element, values, selected) {
  element.replaceChildren(...values.map(({ id, title }) => node('option', {
    text: title,
    attrs: { value: id },
  })));
  if (selected !== undefined) element.value = selected;
}

export function bytes(value) {
  if (value < 1024) return String(value) + ' B';
  return (value / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' KiB';
}

export function timestamp(value) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function table(labels, values) {
  const head = node('thead', {}, node('tr', {}, ...labels.map(text => node('th', { text, attrs: { scope: 'col' } }))));
  const body = node('tbody', {}, ...values.map(row => node('tr', {},
    ...row.map(cell => node('td', {}, typeof cell === 'string' ? cell : cell ?? '—')))));
  return node('div', { className: 'table-wrap' }, node('table', {}, head, body));
}

export function detail(title, open, content) {
  const element = node('details', { className: 'detail-block' }, node('summary', { text: title }), content);
  element.open = open;
  return element;
}

export async function request(path, data) {
  const response = await fetch('/api' + path, data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const output = await response.json();
  if (!response.ok) throw new Error(output.error || 'Workroom request failed');
  return output;
}
