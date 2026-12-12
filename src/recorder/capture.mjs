import { performance } from 'node:perf_hooks';
import { browserCondition } from '../catalog/workspace.mjs';
import { withBrowser } from './chromium.mjs';
import { applyMedia, applyViewport, inspectWitnesses, matchSelectors, pageFacts, playSteps } from './inspect.mjs';
import { styleRequests, trackRequests, transportSummary } from './network.mjs';

function approvedUrl(origin, target) {
  const base = new URL(origin);
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port) {
    throw new TypeError('Browser sampling requires a local workroom origin');
  }
  const url = new URL(target, base);
  if (url.origin !== base.origin || !url.pathname.startsWith('/stage/')) {
    throw new TypeError('Only workroom stages can be sampled');
  }
  return url.href;
}

function stylesheetAddress(value, origin) {
  try {
    const url = new URL(value);
    if (url.origin === origin) return url.pathname;
  } catch {
    return null;
  }
  return null;
}

function styleHeaders(connection, session, origin) {
  const table = new Map();
  const unlisten = connection.subscribe('CSS.styleSheetAdded', session, ({ header }) => {
    if (header.origin !== 'regular') return;
    const path = stylesheetAddress(header.sourceURL, origin);
    if (path) {
      table.set(header.styleSheetId, {
        path,
        frame: header.frameId,
        length: header.length,
        inline: header.isInline,
      });
    }
  });
  return { table, unlisten };
}

function identifyUsage(entries, headers) {
  const joined = [];
  for (const entry of entries) {
    const header = headers.get(entry.styleSheetId);
    if (!header) continue;
    joined.push({
      ...header,
      start: entry.startOffset,
      end: entry.endOffset,
      used: entry.used,
    });
  }
  return joined.sort((a, b) => a.path.localeCompare(b.path) || a.start - b.start);
}

async function prepareTarget({ send }, scenario) {
  await send('Page.enable');
  await send('DOM.enable');
  await send('CSS.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await applyViewport(send, scenario.viewport);
  await applyMedia(send, scenario);
}

async function navigate(target, address) {
  const loaded = target.event('Page.loadEventFired');
  try {
    const [navigation] = await Promise.all([
      target.send('Page.navigate', { url: address }),
      loaded.promise,
    ]);
    if (navigation.errorText) throw new Error(navigation.errorText);
    const document = await target.send('DOM.getDocument');
    if (!document.root.documentURL || document.root.documentURL !== address) {
      throw new Error('Chromium opened an unexpected document');
    }
  } finally {
    loaded.cancel();
  }
}

async function observeTarget(target, settings, address, engine, headers, traffic) {
  const start = performance.now();
  await prepareTarget(target, settings.scenario);
  await target.send('CSS.startRuleUsageTracking');
  await navigate(target, address);
  const timeline = await playSteps(target.send, settings.scenario);
  const [matches, witnesses, facts, tracking] = await Promise.all([
    matchSelectors(target.send, settings.selectors),
    inspectWitnesses(target.send, settings.selectors),
    pageFacts(target.send),
    target.send('CSS.stopRuleUsageTracking'),
  ]);
  const requests = traffic.entries();
  const stylesheetTransport = transportSummary(styleRequests(requests));
  return {
    engine,
    condition: browserCondition(settings.scenario),
    measurementMs: Math.round(performance.now() - start),
    timeline,
    facts,
    matches,
    witnesses,
    requests,
    stylesheetTransport,
    styleTransferBytes: stylesheetTransport.transferBytes,
    usage: identifyUsage(tracking.ruleUsage, headers.table),
    sheets: [...headers.table.values()],
  };
}

export async function captureScene(browser, settings) {
  const { origin } = settings;
  const address = approvedUrl(origin, settings.target);
  const { connection } = browser;
  const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
  const target = {
    send: (method, params) => connection.send(method, params, sessionId),
    event: name => connection.event(name, sessionId),
  };
  const headers = styleHeaders(connection, sessionId, origin);
  const traffic = trackRequests(connection, sessionId, origin);
  try {
    return await observeTarget(target, settings, address, browser.engine, headers, traffic);
  } finally {
    headers.unlisten();
    traffic.dispose();
    await connection.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

export function recordScene(settings) {
  return withBrowser(browser => captureScene(browser, settings));
}
