import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

function renderNodes(nodes, source, include, depth) {
  const indent = '  '.repeat(depth);
  const result = [];
  for (const node of nodes) {
    if (node.type === 'group') {
      const inner = renderNodes(node.children, source, include, depth + 1);
      if (inner.length) {
        result.push(indent + node.head + ' {\n' + inner.join('\n') + '\n' + indent + '}');
      }
    } else if (include.has(node.id)) {
      const original = source.slice(node.start, node.end);
      result.push(indent + original);
    }
  }
  return result;
}

export function emitSheet(sheet, assigned) {
  if (!assigned.size) {
    return '';
  }
  return renderNodes(sheet.tree.nodes, sheet.text, assigned, 0).join('\n') + '\n';
}

export function fileSizes(body) {
  const bytes = Buffer.from(body);
  return {
    bytes: bytes.length,
    gzip: gzipSync(bytes, { level: 6 }).length,
    brotli: brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    }).length,
  };
}

export function contentHash(body) {
  return createHash('sha256').update(body).digest('hex');
}

export function supportedLocalReference(value, sheetUrl) {
  if (!value || /^(?:#|\/|[a-z-]+:)/i.test(value)) {
    return value;
  }
  const resolved = new URL(value, new URL(sheetUrl, 'http://127.0.0.1'));
  return resolved.pathname + resolved.search + resolved.hash;
}

export function rewriteLocalReferences(css, sheetUrl) {
  const reference = /(@import\s+)(["'])([^"']+)\2|url\(\s*(?:(["'])([^"']+)\4|([^)\s]+))\s*\)/gi;
  return css.replace(reference, (whole, prelude, quote, importPath, innerQuote, quoted, bare) => {
    if (prelude) {
      return prelude + quote + supportedLocalReference(importPath, sheetUrl) + quote;
    }
    const value = quoted ?? bare;
    const wrapping = innerQuote ?? '';
    return 'url(' + wrapping + supportedLocalReference(value, sheetUrl) + wrapping + ')';
  });
}

export function compressFile(css, encoding) {
  if (encoding === 'gzip') {
    return gzipSync(css, { level: 6 });
  }
  if (encoding === 'br') {
    return brotliCompressSync(css, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    });
  }
  return css;
}
