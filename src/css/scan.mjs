const whitespace = /\s/u;

export function locationOf(text, offset) {
  const lines = text.slice(0, offset).split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function invalid(text, offset, message) {
  const { line, column } = locationOf(text, offset);
  return new SyntaxError(message + ' at ' + line + ':' + column);
}

function commentEnd(text, start) {
  const end = text.indexOf('*/', start + 2);
  if (end < 0) {
    throw invalid(text, start, 'Unterminated CSS comment');
  }
  return end + 2;
}

function stringEnd(text, start) {
  const quote = text[start];
  for (let offset = start + 1; offset < text.length; offset++) {
    if (text[offset] === '\\') {
      offset++;
    } else if (text[offset] === quote) {
      return offset + 1;
    } else if (text[offset] === '\n' || text[offset] === '\r') {
      throw invalid(text, offset, 'Unexpected newline in CSS string');
    }
  }
  throw invalid(text, start, 'Unterminated CSS string');
}

export function skipTrivia(text, start) {
  let offset = start;
  while (offset < text.length) {
    if (whitespace.test(text[offset])) {
      offset++;
    } else if (text.startsWith('/*', offset)) {
      offset = commentEnd(text, offset);
    } else {
      break;
    }
  }
  return offset;
}

export function findMarker(text, start, markers) {
  const nested = [];
  for (let offset = start; offset < text.length; offset++) {
    const character = text[offset];
    if (character === '\\') {
      offset++;
      continue;
    }
    if (character === '"' || character === "'") {
      offset = stringEnd(text, offset) - 1;
      continue;
    }
    if (text.startsWith('/*', offset)) {
      offset = commentEnd(text, offset) - 1;
      continue;
    }
    if (nested.length === 0 && markers.includes(character)) {
      return offset;
    }
    if (character === '(') {
      nested.push(')');
    } else if (character === '[') {
      nested.push(']');
    } else if (character === '{') {
      nested.push('}');
    } else if (character === ')' || character === ']' || character === '}') {
      if (nested.pop() !== character) {
        throw invalid(text, offset, 'Unbalanced CSS delimiter');
      }
    }
  }
  if (nested.length > 0) {
    throw invalid(text, start, 'Unclosed CSS delimiter');
  }
  return text.length;
}

export function segments(text, separator) {
  const result = [];
  let start = 0;
  while (start < text.length) {
    const edge = findMarker(text, start, separator);
    const value = text.slice(start, edge).trim();
    if (value) {
      result.push(value);
    }
    start = edge + 1;
  }
  return result;
}

export function declarationNames(text) {
  const names = new Set();
  for (const part of segments(text, ';')) {
    const colon = findMarker(part, 0, ':');
    const name = part.slice(skipTrivia(part, 0), colon).trim();
    if (colon < part.length && /^(?:--)?[-_a-zA-Z][a-zA-Z0-9_-]*$/.test(name)) {
      names.add(name.startsWith('--') ? name : name.toLowerCase());
    }
  }
  return [...names];
}

export function removeCommentTrivia(value) {
  let result = '';
  for (let offset = 0; offset < value.length; offset++) {
    if (value[offset] === '"' || value[offset] === "'") {
      const end = stringEnd(value, offset);
      result += value.slice(offset, end);
      offset = end - 1;
    } else if (value.startsWith('/*', offset)) {
      result += ' ';
      offset = commentEnd(value, offset) - 1;
    } else {
      result += value[offset];
    }
  }
  return result.trim();
}
