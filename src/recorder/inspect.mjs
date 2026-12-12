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
  return evaluate(send, queryList => queryList.map(selector => {
    try {
      const matched = [...document.querySelectorAll(selector)];
      return {
        selector,
        count: matched.length,
        nodes: matched.slice(0, 8).map(node => node.getAttribute('data-mark') ?? node.localName),
      };
    } catch {
      return { selector, count: 0, nodes: [], unsupported: true };
    }
  }), selectors);
}

export function inspectWitnesses(send) {
  return evaluate(send, properties => {
    const seen = new Set();
    const witnesses = [];
    for (const element of document.querySelectorAll('[data-mark]')) {
      const mark = element.getAttribute('data-mark');
      if (seen.has(mark)) continue;
      seen.add(mark);
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const styles = Object.fromEntries(properties.map(key => [key, style[key]]));
      const round = number => Math.round(number * 10) / 10;
      witnesses.push({
        mark,
        styles,
        box: { width: round(box.width), height: round(box.height) },
        text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 120),
      });
    }
    return witnesses;
  }, witnessProperties);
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
