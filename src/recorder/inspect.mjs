import { actions } from '../catalog/validate.mjs';

const witnessProperties = [
  'display', 'visibility', 'color', 'backgroundColor', 'borderTopColor',
  'borderTopWidth', 'borderRadius', 'fontSize', 'fontWeight', 'lineHeight',
  'gridTemplateColumns', 'opacity',
];

export function expression(fn, ...args) {
  return '(' + fn.toString() + ')(' + args.map(arg => JSON.stringify(arg)).join(',') + ')';
}

async function evaluate(send, fn, ...args) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: expression(fn, ...args),
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
}

export function applyViewport(send, viewport) {
  return send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: viewport.width,
    screenHeight: viewport.height,
  });
}

export function applyMedia(send, scenario) {
  return send('Emulation.setEmulatedMedia', {
    media: scenario.mode,
    features: [{ name: 'prefers-reduced-motion', value: scenario.motion }],
  });
}

export function settle(send, ms = 0) {
  return evaluate(send, async wait => {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    if (document.fonts) await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return Math.round(performance.now() * 100) / 100;
  }, ms);
}

function locateControl(send, target) {
  return evaluate(send, id => {
    const element = document.querySelector('[data-control="' + id + '"]');
    if (!element) throw new Error('Control is not in this scene: ' + id);
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) throw new Error('Control has no layout box: ' + id);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }, target);
}

async function pointer(send, step) {
  const point = step.action === actions.leave
    ? { x: 1, y: 1 }
    : await locateControl(send, step.target);
  await send('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' });
  if (step.action === actions.click) {
    await send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 });
  }
}

export async function playSteps(send, scenario) {
  const timeline = [{ step: 'open', at: await settle(send) }];
  for (const step of scenario.steps) {
    if (step.action === actions.resize) {
      await applyViewport(send, step.viewport);
    } else if (step.action !== actions.settle) {
      await pointer(send, step);
    }
    const time = await settle(send, step.action === actions.settle ? step.ms : 0);
    timeline.push({ step: step.id, action: step.action, at: time });
  }
  return timeline;
}

export function matchSelectors(send, selectors) {
  return evaluate(send, queryList => {
    const labels = (() => {
      const map = new Map();
      const counts = new Map();
      for (const element of document.querySelectorAll('[data-mark]')) {
        const mark = element.getAttribute('data-mark');
        const ordinal = (counts.get(mark) ?? 0) + 1;
        counts.set(mark, ordinal);
        map.set(element, ordinal === 1 ? mark : mark + '#' + ordinal);
      }
      let anonymous = 0;
      for (const element of document.querySelectorAll('*')) {
        if (map.has(element)) continue;
        anonymous++;
        map.set(element, element.localName + '#' + anonymous);
      }
      return map;
    })();

    const splitTerms = value => {
      const terms = [];
      let depth = 0;
      let quote = null;
      let start = 0;
      for (let index = 0; index < value.length; index++) {
        const character = value[index];
        if (quote) {
          if (character === '\\') index++;
          else if (character === quote) quote = null;
        } else if (character === '"' || character === "'") {
          quote = character;
        } else if (character === '(' || character === '[') {
          depth++;
        } else if (character === ')' || character === ']') {
          depth--;
        } else if (character === ',' && depth === 0) {
          const term = value.slice(start, index).trim();
          if (term) terms.push(term);
          start = index + 1;
        }
      }
      const term = value.slice(start).trim();
      if (term) terms.push(term);
      return terms;
    };

    const pseudoTail = /^(.*?)::?(before|after)\s*$/i;

    return queryList.map(selector => {
      const terms = splitTerms(selector);
      const pseudos = [];
      const elements = [];
      const seen = new Set();
      let unsupported = false;
      for (const term of terms) {
        const pseudo = pseudoTail.exec(term);
        const hostSelector = pseudo ? (pseudo[1].trim() || '*') : term;
        let hosts;
        try {
          hosts = [...document.querySelectorAll(hostSelector)];
        } catch {
          unsupported = true;
          continue;
        }
        for (const element of hosts) {
          if (!seen.has(element)) {
            seen.add(element);
            elements.push(element);
          }
        }
        if (!pseudo) continue;
        const position = pseudo[2].toLowerCase();
        pseudos.push({
          position,
          hostSelector,
          count: hosts.length,
          hosts: hosts.slice(0, 20).map(element => {
            const style = getComputedStyle(element, '::' + position);
            return {
              mark: labels.get(element) ?? element.localName,
              content: style.content,
              color: style.color,
              display: style.display,
              visibility: style.visibility,
            };
          }),
        });
      }
      const nodes = elements.slice(0, 8).map(element => labels.get(element) ?? element.localName);
      return { selector, count: unsupported ? 0 : elements.length, nodes, unsupported, pseudos };
    });
  }, selectors);
}

export function inspectWitnesses(send, selectors = []) {
  return evaluate(send, (properties, queryList) => {
    const labels = (() => {
      const map = new Map();
      const counts = new Map();
      for (const element of document.querySelectorAll('[data-mark]')) {
        const mark = element.getAttribute('data-mark');
        const ordinal = (counts.get(mark) ?? 0) + 1;
        counts.set(mark, ordinal);
        map.set(element, ordinal === 1 ? mark : mark + '#' + ordinal);
      }
      let anonymous = 0;
      for (const element of document.querySelectorAll('*')) {
        if (map.has(element)) continue;
        anonymous++;
        map.set(element, element.localName + '#' + anonymous);
      }
      return map;
    })();
    const label = element => labels.get(element) ?? element.localName;

    const splitTerms = value => {
      const terms = [];
      let depth = 0;
      let quote = null;
      let start = 0;
      for (let index = 0; index < value.length; index++) {
        const character = value[index];
        if (quote) {
          if (character === '\\') index++;
          else if (character === quote) quote = null;
        } else if (character === '"' || character === "'") {
          quote = character;
        } else if (character === '(' || character === '[') {
          depth++;
        } else if (character === ')' || character === ']') {
          depth--;
        } else if (character === ',' && depth === 0) {
          const term = value.slice(start, index).trim();
          if (term) terms.push(term);
          start = index + 1;
        }
      }
      const term = value.slice(start).trim();
      if (term) terms.push(term);
      return terms;
    };
    const pseudoTail = /^(.*?)::?(before|after)\s*$/i;

    const witnesses = [];
    const round = number => Math.round(number * 10) / 10;
    const recorded = new Set();
    const recordPseudo = (element, position) => {
      const key = element;
      const token = position + ':' + (key ? label(key) : '');
      if (recorded.has(token)) return;
      recorded.add(token);
      const pseudoStyle = getComputedStyle(element, '::' + position);
      const content = pseudoStyle.content;
      if (content === 'none' || content === 'normal' || content === undefined) return;
      witnesses.push({
        mark: label(element) + '::' + position,
        kind: 'pseudo',
        host: label(element),
        position,
        styles: {
          content,
          color: pseudoStyle.color,
          backgroundColor: pseudoStyle.backgroundColor,
          fontSize: pseudoStyle.fontSize,
          fontWeight: pseudoStyle.fontWeight,
          display: pseudoStyle.display,
          visibility: pseudoStyle.visibility,
          opacity: pseudoStyle.opacity,
        },
        box: { width: null, height: null },
        text: content,
      });
    };
    for (const element of document.querySelectorAll('[data-mark]')) {
      const mark = label(element);
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      witnesses.push({
        mark,
        styles: Object.fromEntries(properties.map(key => [key, style[key]])),
        box: { width: round(box.width), height: round(box.height) },
        text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 120),
      });
      for (const position of ['before', 'after']) recordPseudo(element, position);
    }
    for (const selector of queryList) {
      for (const term of splitTerms(selector)) {
        const pseudo = pseudoTail.exec(term);
        if (!pseudo) continue;
        let hosts;
        try {
          hosts = [...document.querySelectorAll(pseudo[1].trim() || '*')];
        } catch {
          continue;
        }
        for (const element of hosts) recordPseudo(element, pseudo[2].toLowerCase());
      }
    }
    return witnesses;
  }, witnessProperties, selectors);
}

export function pageFacts(send) {
  return evaluate(send, () => {
    const nav = performance.getEntriesByType('navigation')[0];
    const round = number => Math.round(number * 100) / 100;
    return {
      viewport: { width: innerWidth, height: innerHeight },
      media: matchMedia('print').matches ? 'print' : 'screen',
      motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduce' : 'no-preference',
      elements: document.getElementsByTagName('*').length,
      frames: window.frames.length,
      navigation: nav ? { response: round(nav.responseEnd), load: round(nav.loadEventEnd) } : null,
      paints: performance.getEntriesByType('paint').map(paint => ({
        name: paint.name,
        at: round(paint.startTime),
      })),
    };
  });
}
