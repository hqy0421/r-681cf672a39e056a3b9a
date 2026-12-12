import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { compressFile } from '../css/render.mjs';
import { openCatalog } from '../catalog/workspace.mjs';
import { assetFor, sceneDelivery } from '../packaging/plan.mjs';
import { downloadPlan } from '../packaging/delivery.mjs';
import { recordingDossier } from '../packaging/dossier.mjs';
import { openArchive } from './archive.mjs';
import { legendDocument, stageDocument } from './stages.mjs';
import { workroom } from './workroom.mjs';

const sourceWeb = new URL('../web/', import.meta.url);
const cssType = 'text/css; charset=utf-8';
const htmlType = 'text/html; charset=utf-8';
const jsType = 'text/javascript; charset=utf-8';

const webAssets = new Map([
  ['/web/app.js', ['app.js', jsType]],
  ['/web/panels.js', ['panels.js', jsType]],
  ['/web/client.js', ['client.js', jsType]],
  ['/web/stage.js', ['stage.js', jsType]],
  ['/web/workroom.css', ['workroom.css', cssType]],
]);

function statusError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function send(response, status, type, data, headers) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(data),
    ...headers,
  });
  response.end(data);
}

function json(response, status, data) {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(data));
}

function encoding(request) {
  const preferences = String(request.headers['accept-encoding'] ?? '').split(',').map(item => item.trim());
  for (const entry of preferences) {
    const [name, ratio] = entry.split(';').map(item => item.trim());
    if (ratio && /^q=0(?:\.0+)?$/.test(ratio)) continue;
    if (name === 'gzip' || name === 'br') return name;
  }
  return null;
}

function stylesheet(response, request, css, name) {
  const selected = encoding(request);
  const headers = { Vary: 'Accept-Encoding' };
  if (selected) headers['Content-Encoding'] = selected;
  if (name) headers['Content-Disposition'] = 'attachment; filename="' + name + '"';
  send(response, 200, cssType, compressFile(css, selected), headers);
}

async function body(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 64 * 1024) throw statusError(413, 'The workroom input is too large');
    chunks.push(chunk);
  }
  if (length === 0) return {};
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Expected a JSON object');
  return input;
}

function route(pattern, method, handler) {
  return { pattern, method, handler };
}

function matches(routes, method, path) {
  for (const item of routes) {
    if (item.method !== method) continue;
    const match = item.pattern.exec(path);
    if (match) return { handler: item.handler, params: match.slice(1).map(decodeURIComponent) };
  }
  return null;
}

function apiRoutes(room) {
  return [
    route(/^\/api\/workroom$/, 'GET', () => room.describe()),
    route(/^\/api\/runs$/, 'GET', () => room.runs()),
    route(/^\/api\/runs$/, 'POST', ({ request, origin }) => body(request).then(data => room.capture(data, origin))),
    route(/^\/api\/runs\/([^/]+)$/, 'GET', ({ params }) => room.run(params[0])),
    route(/^\/api\/matrix$/, 'POST', ({ request }) => body(request).then(room.matrix)),
    route(/^\/api\/revision$/, 'POST', ({ request }) => body(request).then(room.revision)),
    route(/^\/api\/rules\/([^/]+)\/([^/]+)$/, 'GET', ({ params }) => room.rule(...params)),
    route(/^\/api\/plans$/, 'GET', () => room.plans()),
    route(/^\/api\/plans$/, 'POST', ({ request }) => body(request).then(room.createPlan)),
    route(/^\/api\/plans\/([^/]+)$/, 'GET', ({ params }) => room.plan(params[0])),
    route(/^\/api\/plans\/([^/]+)\/proofs$/, 'GET', ({ params }) => room.proofs(params[0])),
    route(/^\/api\/plans\/([^/]+)\/proofs$/, 'POST', ({ params, request, origin }) =>
      body(request).then(data => room.proof(params[0], data, origin))),
    route(/^\/api\/plans\/([^/]+)\/release$/, 'GET', ({ params }) => room.release(params[0])),
    route(/^\/api\/proofs\/([^/]+)$/, 'GET', ({ params }) => room.report(params[0])),
  ];
}

async function stage({ catalog, room, url, versionId, sceneId }) {
  const version = catalog.version(versionId);
  if (sceneId === 'legend-frame') return legendDocument(version);
  const scenario = catalog.scenario(sceneId);
  const candidate = url.searchParams.get('plan');
  let links = version.entries.map(sheet => sheet.url);
  if (candidate) {
    const plan = await room.rawPlan(candidate);
    if (plan.source.version !== versionId || plan.source.hash !== version.hash) {
      throw statusError(409, 'Preview plan belongs to a different source revision');
    }
    links = sceneDelivery(plan, sceneId).files.map(file => '/bundle/' + plan.id + '/' + file);
  }
  return stageDocument({ version, scenario, links });
}

function attachment(response, name, data, type) {
  send(response, 200, type, data, { 'Content-Disposition': 'attachment; filename="' + name + '"' });
}

async function downloads(room, catalog, response, pathname) {
  const planPath = /^\/deliveries\/([a-z0-9-]+)\.zip$/.exec(pathname);
  if (planPath) {
    const plan = await room.rawPlan(planPath[1]);
    const version = catalog.version(plan.source.version);
    if (version.hash !== plan.source.hash) throw statusError(409, 'The source revision has changed');
    attachment(response, plan.id + '.zip', downloadPlan(plan, version), 'application/zip');
    return true;
  }
  const runPath = /^\/recordings\/([a-z0-9-]+)\.html$/.exec(pathname);
  if (runPath) {
    const run = await room.run(runPath[1]);
    attachment(response, run.id + '.html', recordingDossier(run), htmlType);
    return true;
  }
  return false;
}

async function assets({ room, catalog, request, response, url, web }) {
  if (request.method !== 'GET') return false;
  if (await downloads(room, catalog, response, url.pathname)) return true;
  if (url.pathname === '/') {
    send(response, 200, htmlType, await readFile(new URL('workroom.html', web)));
    return true;
  }
  const entry = webAssets.get(url.pathname);
  if (entry) {
    const [path, type] = entry;
    send(response, 200, type, await readFile(new URL(path, web)));
    return true;
  }
  const file = /^\/styles\/([a-z0-9-]+)\/([a-z0-9-]+\.css)$/.exec(url.pathname);
  if (file) {
    const sheet = catalog.version(file[1]).sheet(file[2]);
    stylesheet(response, request, sheet.text);
    return true;
  }
  const pack = /^\/bundle\/([a-z0-9-]+)\/([a-z0-9-]+\.css)$/.exec(url.pathname);
  if (pack) {
    const asset = assetFor(await room.rawPlan(pack[1]), pack[2]);
    stylesheet(response, request, asset.css, url.searchParams.has('download') ? asset.name : null);
    return true;
  }
  const page = /^\/stage\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(url.pathname);
  if (page) {
    const html = await stage({ room, catalog, url, versionId: page[1], sceneId: page[2] });
    send(response, 200, htmlType, html);
    return true;
  }
  return false;
}

export async function startWorkroom({
  port = 0,
  host = '127.0.0.1',
  directory = fileURLToPath(new URL('../../.atlas/', import.meta.url)),
  web = sourceWeb,
} = {}) {
  if (host !== '127.0.0.1') throw new Error('The workroom listens on loopback only');
  const catalog = await openCatalog();
  const room = workroom({ catalog, archive: openArchive(directory) });
  const routes = apiRoutes(room);
  let origin;
  const server = createServer(async (request, response) => {
    try {
      const sentOrigin = request.headers.origin;
      if (request.method === 'POST' && sentOrigin && sentOrigin !== origin) {
        throw statusError(403, 'Use this workroom origin');
      }
      const url = new URL(request.url, origin);
      if (url.origin !== origin) throw statusError(400, 'Expected a local request');
      const match = matches(routes, request.method, url.pathname);
      if (match) {
        json(response, request.method === 'POST' ? 201 : 200, await match.handler({
          request, url, origin, params: match.params,
        }));
        return;
      }
      if (await assets({ room, catalog, request, response, url, web })) return;
      throw statusError(404, 'Workroom route not found');
    } catch (error) {
      const status = error.status ?? (error instanceof TypeError || error instanceof SyntaxError ? 400 : 500);
      if (status === 500) console.error(error);
      if (!response.headersSent && !response.destroyed) {
        json(response, status, { error: error.message });
      } else {
        response.destroy();
      }
    }
  });
  const listening = once(server, 'listening');
  server.listen(port, host);
  await listening;
  origin = 'http://' + host + ':' + server.address().port;
  return {
    origin,
    catalog,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
