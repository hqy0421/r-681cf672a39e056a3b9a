import { declarationNames, findMarker, locationOf, removeCommentTrivia, skipTrivia } from './scan.mjs';

const groups = new Set(['media', 'supports', 'container', 'layer', 'scope', 'starting-style']);
const identifyAtRule = value => /^@([-\w]+)/.exec(value)?.[1]?.toLowerCase();

function readStatement(text, start) {
  const marker = findMarker(text, start, ';{}');
  const head = removeCommentTrivia(text.slice(start, marker));
  const at = identifyAtRule(head);
  if (text[marker] === ';' && at) {
    return { type: 'directive', at, head, start, end: marker + 1 };
  }
  if (text[marker] !== '{' || !head) {
    const { line, column } = locationOf(text, start);
    throw new SyntaxError('Expected standalone CSS rule at ' + line + ':' + column);
  }
  const close = findMarker(text, marker + 1, '}');
  if (close === text.length) {
    throw new SyntaxError('Missing closing brace for ' + head);
  }
  const end = close + 1;
  const body = text.slice(marker + 1, close);
  if (at && groups.has(at)) {
    return {
      type: 'group',
      at, head, start, end,
      children: readStatements(text, marker + 1, close),
    };
  }
  if (at) {
    return { type: 'definition', at, head, start, end };
  }
  return {
    type: 'rule',
    head, start, end,
    properties: declarationNames(body),
  };
}

function readStatements(text, start, until) {
  const nodes = [];
  let offset = skipTrivia(text, start);
  while (offset < until) {
    const node = readStatement(text, offset);
    if (node.end > until) {
      throw new SyntaxError('Rule extends beyond its group: ' + node.head);
    }
    nodes.push(node);
    offset = skipTrivia(text, node.end);
  }
  return nodes;
}

function collectRules(nodes, text, file, prefix, context, results) {
  nodes.forEach((node, index) => {
    const address = [...prefix, index];
    if (node.type === 'group') {
      collectRules(node.children, text, file, address, [...context, node.head], results);
      return;
    }
    const id = file + ':' + address.join('.');
    node.id = id;
    const sourceText = text.slice(node.start, node.end);
    results.push({
      id,
      type: node.type,
      at: node.at ?? null,
      selector: node.type === 'rule' ? node.head : null,
      label: node.head,
      context,
      file,
      start: node.start,
      end: node.end,
      ...locationOf(text, node.start),
      properties: node.properties ?? [],
      bytes: Buffer.byteLength(sourceText),
      text: sourceText,
    });
  });
}

export function parseStylesheet(text, file) {
  const nodes = readStatements(text, 0, text.length);
  const rules = [];
  collectRules(nodes, text, file, [], [], rules);
  return { nodes, rules };
}

export function indexRules(version) {
  return version.sheets.flatMap(sheet => sheet.tree.rules.map(rule => ({
    ...rule,
    url: sheet.url,
    sourceKind: sheet.kind,
    sourceHash: sheet.hash,
  })));
}

export function sourceExcerpt(rule, limit = 800) {
  if (rule.text.length <= limit) {
    return rule.text;
  }
  return rule.text.slice(0, limit) + '…';
}
