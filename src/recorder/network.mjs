function round(value) {
  return Math.round(value * 100) / 100;
}

function localUrl(origin, value) {
  try {
    return new URL(value).origin === origin;
  } catch {
    return false;
  }
}

function responseHeader(headers, name) {
  const key = Object.keys(headers ?? {}).find(value => value.toLowerCase() === name);
  return key ? String(headers[key]) : null;
}

function bodyLength(headers) {
  const value = responseHeader(headers, 'content-length');
  if (value === null || !/^\d+$/.test(value)) return null;
  const bytes = Number(value);
  return Number.isSafeInteger(bytes) ? bytes : null;
}

export function trackRequests(connection, session, origin) {
  const active = new Map();
  let first = null;
  const listen = (name, action) => connection.subscribe(name, session, action);
  const disposers = [
    listen('Network.requestWillBeSent', event => {
      if (!localUrl(origin, event.request.url)) return;
      first ??= event.timestamp;
      active.set(event.requestId, {
        path: new URL(event.request.url).pathname,
        type: event.type ?? 'Other',
        start: round((event.timestamp - first) * 1000),
        status: null,
        encoding: null,
        bodyBytes: null,
        responseStart: null,
        transferBytes: null,
        received: null,
        cache: false,
        error: null,
      });
    }),
    listen('Network.responseReceived', event => {
      const request = active.get(event.requestId);
      if (!request) return;
      request.type = event.type;
      request.status = event.response.status;
      request.encoding = responseHeader(event.response.headers, 'content-encoding') ?? 'identity';
      request.bodyBytes = bodyLength(event.response.headers);
      request.responseStart = round((event.timestamp - first) * 1000);
      request.cache ||= event.response.fromDiskCache;
    }),
    listen('Network.requestServedFromCache', event => {
      const request = active.get(event.requestId);
      if (request) request.cache = true;
    }),
    listen('Network.loadingFinished', event => {
      const request = active.get(event.requestId);
      if (!request) return;
      request.transferBytes = event.encodedDataLength;
      request.received = round((event.timestamp - first) * 1000);
    }),
    listen('Network.loadingFailed', event => {
      const request = active.get(event.requestId);
      if (request) request.error = event.errorText;
    }),
  ];
  return {
    entries() {
      return [...active.values()].map(request => ({ ...request }));
    },
    dispose() {
      for (const dispose of disposers) dispose();
    },
  };
}

export function styleRequests(entries) {
  return entries.filter(entry => entry.type === 'Stylesheet');
}

export function totalTransfer(entries) {
  return entries.reduce((bytes, request) => bytes + (request.transferBytes ?? 0), 0);
}

export function transportSummary(entries) {
  let bodyBytes = 0;
  let measured = 0;
  let failed = 0;
  const encodings = {};
  for (const request of entries) {
    if (request.error || request.status !== 200) failed++;
    if (request.bodyBytes !== null && request.bodyBytes !== undefined) {
      measured++;
      bodyBytes += request.bodyBytes;
    }
    if (request.encoding) encodings[request.encoding] = (encodings[request.encoding] ?? 0) + 1;
  }
  return {
    requests: entries.length,
    measured,
    failed,
    bodyBytes,
    transferBytes: totalTransfer(entries),
    encodings,
  };
}
